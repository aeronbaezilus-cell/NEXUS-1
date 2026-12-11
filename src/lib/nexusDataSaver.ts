/**
 * Flexible Data Saver & Network Optimization for NEXUS #1.
 * Keeps all features intact while minimizing data usage on metered or mobile connections.
 */

const DATA_MODE_KEY = 'nexus_data_mode_v1';
const STYLE_ID = 'nexus-datasaver-styles';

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
    window.dispatchEvent(new CustomEvent('nexus-data-mode-change', { detail: { mode } }));
  } catch {
    // ignore
  }
}

export function isDataSaverActive(): boolean {
  const mode = getDataMode();
  if (mode === 'saver') return true;
  if (mode === 'full') return false;
  try {
    const conn = (
      navigator as unknown as {
        connection?: { saveData?: boolean; effectiveType?: string; type?: string };
      }
    ).connection;
    if (conn) {
      if (conn.saveData === true) return true;
      if (
        conn.effectiveType === 'slow-2g' ||
        conn.effectiveType === '2g' ||
        conn.effectiveType === '3g'
      ) {
        return true;
      }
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

export function getPreferredDownloaderQuality(): 'best' | '1080' | '720' | '480' | '360' {
  return isDataSaverActive() ? '480' : 'best';
}

export function getBrowserScreencastQuality(): {
  quality: number;
  everyNthFrame: number;
  pollMs: number;
} {
  return isDataSaverActive()
    ? { quality: 40, everyNthFrame: 2, pollMs: 4500 }
    : { quality: 68, everyNthFrame: 1, pollMs: 2400 };
}

function ensureStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = `
    .nds-overlay {
      position: fixed;
      inset: 0;
      z-index: 98;
      background: rgba(6, 7, 10, 0.84);
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      color: #f4f4f5;
      font-family: Inter, system-ui, -apple-system, sans-serif;
    }
    .nds-panel {
      width: 100%;
      max-width: 440px;
      border-radius: 22px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.16));
      background: rgba(12, 13, 17, 0.96);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.72);
      overflow: hidden;
    }
    .nds-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 14px 16px;
      border-bottom: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.1));
    }
    .nds-title {
      font-size: 15px;
      font-weight: 700;
      margin: 0;
      color: #fafafa;
    }
    .nds-close {
      min-width: 36px;
      min-height: 36px;
      border-radius: 10px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.12));
      background: rgba(255, 255, 255, 0.05);
      color: #e4e4e7;
      cursor: pointer;
    }
    .nds-body {
      padding: 14px 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .nds-opt {
      width: 100%;
      padding: 12px;
      border-radius: 14px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.12));
      background: rgba(255, 255, 255, 0.03);
      color: #f4f4f5;
      text-align: left;
      cursor: pointer;
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
    }
    .nds-opt[data-active="true"] {
      border-color: var(--nexus-line-active, rgba(255, 255, 255, 0.45));
      background: rgba(255, 255, 255, 0.11);
    }
    .nds-opt-title {
      font-size: 13.5px;
      font-weight: 600;
    }
    .nds-opt-sub {
      font-size: 11.5px;
      color: rgba(161, 161, 170, 0.9);
      margin-top: 3px;
      line-height: 1.4;
    }
    .nds-dot {
      width: 18px;
      height: 18px;
      border-radius: 999px;
      border: 1.5px solid rgba(255, 255, 255, 0.35);
      flex-shrink: 0;
      margin-top: 2px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .nds-opt[data-active="true"] .nds-dot::after {
      content: '';
      width: 8px;
      height: 8px;
      border-radius: 999px;
      background: #ffffff;
    }
  `;
  document.head.appendChild(st);
}

export function openDataSaverModal(
  onChanged?: (mode: DataMode) => void,
  onToast?: (msg: string) => void,
): void {
  if (typeof document === 'undefined') return;
  ensureStyles();
  document.getElementById('nexus-datasaver-overlay')?.remove();

  const overlay = document.createElement('div');
  overlay.id = 'nexus-datasaver-overlay';
  overlay.className = 'nds-overlay';
  overlay.setAttribute('data-nexus-modal', 'true');

  const panel = document.createElement('div');
  panel.className = 'nds-panel';
  overlay.appendChild(panel);

  const head = document.createElement('div');
  head.className = 'nds-head';
  const title = document.createElement('h2');
  title.className = 'nds-title';
  title.textContent = 'Flexible Data Saver';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'nds-close';
  closeBtn.setAttribute('aria-label', 'Close Data Saver');
  closeBtn.textContent = '×';
  head.appendChild(title);
  head.appendChild(closeBtn);
  panel.appendChild(head);

  const body = document.createElement('div');
  body.className = 'nds-body';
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

  const choices: Array<{ id: DataMode; title: string; sub: string }> = [
    {
      id: 'auto',
      title: 'Auto (Smart Wi-Fi / Cellular)',
      sub: 'Full quality on Wi-Fi, automatically saves mobile data on cellular or OS Data Saver.',
    },
    {
      id: 'saver',
      title: 'Low Data Saver (Always On)',
      sub: 'Keeps all player, MKV audio, PDF & MP3 features on-device with minimal network usage.',
    },
    {
      id: 'full',
      title: 'Full Quality (Unrestricted)',
      sub: 'Uses maximum stream quality, 4K downloads, and full browser screencast resolution.',
    },
  ];

  const renderChoices = () => {
    body.innerHTML = '';
    const active = getDataMode();
    for (const c of choices) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nds-opt';
      btn.setAttribute('data-active', String(active === c.id));

      const left = document.createElement('div');
      const t = document.createElement('div');
      t.className = 'nds-opt-title';
      t.textContent = c.title;
      const s = document.createElement('div');
      s.className = 'nds-opt-sub';
      s.textContent = c.sub;
      left.appendChild(t);
      left.appendChild(s);

      const dot = document.createElement('span');
      dot.className = 'nds-dot';

      btn.appendChild(left);
      btn.appendChild(dot);
      btn.addEventListener('click', () => {
        setDataMode(c.id);
        onChanged?.(c.id);
        onToast?.(`Data mode: ${c.title}`);
        renderChoices();
      });
      body.appendChild(btn);
    }
  };

  renderChoices();
  document.body.appendChild(overlay);
}
