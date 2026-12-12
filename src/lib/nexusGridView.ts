/**
 * Grid View Toggle & Responsive Card Grid Layout for NEXUS #1
 * Provides the emerald 2x2 Grid View toggle button across Audio/Videos, PDFs, and Files.
 */

const GRID_VIEW_STORAGE_KEY = 'nexus_grid_view_v1';
const STYLE_ID = '__nexus-grid-view-styles__';

let gridEnabled = false;
let initialized = false;
const mountedButtons = new Set<HTMLButtonElement>();

function readStoredGridState(): boolean {
  try {
    return localStorage.getItem(GRID_VIEW_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function saveGridState(active: boolean): void {
  try {
    localStorage.setItem(GRID_VIEW_STORAGE_KEY, active ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

function applyGridAttribute(active: boolean): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (active) {
    root.setAttribute('data-nexus-grid', '1');
  } else {
    root.removeAttribute('data-nexus-grid');
  }
}

function createGridIconSvg(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.15');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  for (const [x, y] of [
    [3.2, 3.2],
    [13.3, 3.2],
    [3.2, 13.3],
    [13.3, 13.3],
  ]) {
    const rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('x', String(x));
    rect.setAttribute('y', String(y));
    rect.setAttribute('width', '7.5');
    rect.setAttribute('height', '7.5');
    rect.setAttribute('rx', '2.1');
    svg.appendChild(rect);
  }
  return svg;
}

function syncButtonAppearance(btn: HTMLButtonElement): void {
  const variant = btn.getAttribute('data-variant') || 'header';
  btn.setAttribute('aria-pressed', gridEnabled ? 'true' : 'false');
  btn.setAttribute('title', gridEnabled ? 'Switch to List View' : 'Switch to Grid View');
  if (gridEnabled) {
    btn.style.color = '#34d399';
    btn.style.backgroundColor = 'rgba(52, 211, 153, 0.14)';
    btn.style.borderColor = 'rgba(52, 211, 153, 0.45)';
    btn.style.boxShadow = '0 0 12px rgba(52, 211, 153, 0.18)';
  } else if (variant === 'box') {
    btn.style.color = 'rgba(52, 211, 153, 0.8)';
    btn.style.backgroundColor = 'rgb(24, 24, 27)';
    btn.style.borderColor = 'rgb(39, 39, 42)';
    btn.style.boxShadow = 'none';
  } else {
    btn.style.color = 'rgba(52, 211, 153, 0.78)';
    btn.style.backgroundColor = 'transparent';
    btn.style.borderColor = 'transparent';
    btn.style.boxShadow = 'none';
  }
}

function syncAllButtons(): void {
  for (const btn of Array.from(mountedButtons)) {
    if (!btn.isConnected) {
      mountedButtons.delete(btn);
      continue;
    }
    syncButtonAppearance(btn);
  }
}

function ensureGridStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = `
    .nexus-grid-toggle-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border-width: 1px;
      border-style: solid;
      transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease, box-shadow 150ms ease, transform 120ms ease;
      cursor: pointer;
      flex-shrink: 0;
    }
    .nexus-grid-toggle-btn:active {
      transform: scale(0.94);
    }
    .nexus-grid-toggle-btn[data-variant="header"] {
      width: 40px;
      height: 40px;
      border-radius: 9999px;
    }
    .nexus-grid-toggle-btn[data-variant="box"] {
      min-width: 40px;
      min-height: 40px;
      border-radius: 12px;
    }

    /* Songs, Audiobooks, Recent, Search, Playlist & Folder tracks */
    html[data-nexus-grid="1"] .nexus-grid-tracks {
      display: grid !important;
      grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
      gap: 10px !important;
      padding: 12px !important;
      border: none !important;
      background: transparent !important;
      overflow: visible !important;
    }
    @media (min-width: 640px) {
      html[data-nexus-grid="1"] .nexus-grid-tracks {
        grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
      }
    }
    @media (min-width: 1024px) {
      html[data-nexus-grid="1"] .nexus-grid-tracks {
        grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
      }
    }
    @media (min-width: 1280px) {
      html[data-nexus-grid="1"] .nexus-grid-tracks {
        grid-template-columns: repeat(5, minmax(0, 1fr)) !important;
      }
    }

    html[data-nexus-grid="1"] .nexus-grid-tracks > div {
      position: relative !important;
      display: grid !important;
      grid-template-columns: minmax(0, 1fr) auto !important;
      grid-template-rows: auto auto !important;
      align-items: center !important;
      gap: 6px !important;
      min-height: 0 !important;
      padding: 10px !important;
      border-radius: 16px !important;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.1)) !important;
      background: rgba(255, 255, 255, 0.03) !important;
      border-top-width: 1px !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-tracks > p {
      grid-column: 1 / -1 !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-tracks > div > [data-pick-rail="true"] {
      position: absolute !important;
      top: 8px !important;
      left: 8px !important;
      z-index: 6 !important;
      width: 34px !important;
      height: 34px !important;
      background: rgba(0, 0, 0, 0.68) !important;
      border-radius: 10px !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-tracks > div > button:not([data-no-longpress]) {
      grid-column: 1 / -1 !important;
      grid-row: 1 !important;
      flex-direction: column !important;
      align-items: stretch !important;
      gap: 8px !important;
      padding: 0 !important;
      width: 100% !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-tracks > div > button:not([data-no-longpress]) > div:first-child {
      width: 100% !important;
      height: auto !important;
      aspect-ratio: 1 / 1 !important;
      border-radius: 12px !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-tracks > div > button:not([data-no-longpress]) > div:first-child svg {
      width: 30px !important;
      height: 30px !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-tracks > div > button:not([data-no-longpress]) > div:nth-child(2) {
      width: 100% !important;
      flex: 0 0 auto !important;
      min-width: 0 !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-tracks > div > button:not([data-no-longpress]) > div:nth-child(2) > div {
      max-width: 100% !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-tracks > div > button:not([data-no-longpress]) > div:nth-child(2) p:first-child {
      font-size: 13.5px !important;
      line-height: 1.3 !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-tracks > div > div.shrink-0.text-right {
      grid-column: 1 !important;
      grid-row: 2 !important;
      text-align: left !important;
      display: flex !important;
      align-items: center !important;
      gap: 6px !important;
      min-width: 0 !important;
      overflow: hidden !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-tracks > div > button[data-no-longpress="true"]:nth-last-of-type(2) {
      grid-column: 1 !important;
      grid-row: 2 !important;
      justify-self: start !important;
      min-height: 32px !important;
      min-width: 32px !important;
      height: 32px !important;
      width: 32px !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-tracks > div > button[data-no-longpress="true"]:last-of-type {
      grid-column: 2 !important;
      grid-row: 2 !important;
      justify-self: end !important;
      min-height: 32px !important;
      min-width: 32px !important;
      height: 32px !important;
      width: 32px !important;
    }

    /* Saved Videos Grid */
    html[data-nexus-grid="1"] .nexus-grid-videos {
      display: grid !important;
      grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
      gap: 10px !important;
      padding: 12px !important;
    }
    @media (min-width: 768px) {
      html[data-nexus-grid="1"] .nexus-grid-videos {
        grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
      }
    }
    @media (min-width: 1280px) {
      html[data-nexus-grid="1"] .nexus-grid-videos {
        grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
      }
    }
    html[data-nexus-grid="1"] .nexus-grid-videos > div {
      position: relative !important;
      display: grid !important;
      grid-template-columns: minmax(0, 1fr) auto !important;
      grid-template-rows: auto auto !important;
      align-items: center !important;
      gap: 6px !important;
      min-height: 0 !important;
      padding: 8px !important;
      border-radius: 16px !important;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.1)) !important;
      background: rgba(255, 255, 255, 0.03) !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-videos > div > [data-pick-rail="true"] {
      position: absolute !important;
      top: 10px !important;
      left: 10px !important;
      z-index: 6 !important;
      width: 34px !important;
      height: 34px !important;
      background: rgba(0, 0, 0, 0.7) !important;
      border-radius: 10px !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-videos > div > button:first-of-type {
      grid-column: 1 / -1 !important;
      grid-row: 1 !important;
      flex-direction: column !important;
      align-items: stretch !important;
      gap: 8px !important;
      width: 100% !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-videos > div > button:first-of-type > div:first-child {
      width: 100% !important;
      height: auto !important;
      aspect-ratio: 16 / 9 !important;
      border-radius: 12px !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-videos > div > button:nth-of-type(2) {
      grid-column: 1 !important;
      grid-row: 2 !important;
      justify-self: start !important;
      height: 34px !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-videos > div > button:nth-of-type(3) {
      grid-column: 2 !important;
      grid-row: 2 !important;
      justify-self: end !important;
      height: 34px !important;
      width: 34px !important;
    }

    /* Artists & Albums Grid */
    html[data-nexus-grid="1"] .nexus-grid-cards {
      display: grid !important;
      grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
      gap: 10px !important;
      padding: 12px !important;
    }
    @media (min-width: 768px) {
      html[data-nexus-grid="1"] .nexus-grid-cards {
        grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
      }
    }
    @media (min-width: 1280px) {
      html[data-nexus-grid="1"] .nexus-grid-cards {
        grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
      }
    }
    html[data-nexus-grid="1"] .nexus-grid-cards > button {
      flex-direction: column !important;
      align-items: stretch !important;
      justify-content: flex-start !important;
      gap: 8px !important;
      padding: 10px !important;
      border-radius: 16px !important;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.1)) !important;
      background: rgba(255, 255, 255, 0.03) !important;
      border-top-width: 1px !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-cards > button > div:first-child {
      flex-direction: column !important;
      align-items: stretch !important;
      gap: 8px !important;
      width: 100% !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-cards > button > div:first-child > div:first-child {
      width: 100% !important;
      height: auto !important;
      aspect-ratio: 1 / 1 !important;
      border-radius: 12px !important;
    }

    /* Audio Folders Grid */
    html[data-nexus-grid="1"] .nexus-grid-folders {
      display: grid !important;
      grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
      gap: 10px !important;
      padding: 12px !important;
    }
    @media (min-width: 768px) {
      html[data-nexus-grid="1"] .nexus-grid-folders {
        grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
      }
    }
    html[data-nexus-grid="1"] .nexus-grid-folders > button {
      flex-direction: column !important;
      align-items: flex-start !important;
      gap: 8px !important;
      padding: 12px !important;
      border-radius: 14px !important;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.1)) !important;
      background: rgba(255, 255, 255, 0.03) !important;
    }

    /* PDF Reader Grid */
    html[data-nexus-grid="1"] .nexus-grid-pdfs {
      display: grid !important;
      grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
      gap: 10px !important;
      padding: 12px !important;
    }
    @media (min-width: 768px) {
      html[data-nexus-grid="1"] .nexus-grid-pdfs {
        grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
      }
    }
    @media (min-width: 1280px) {
      html[data-nexus-grid="1"] .nexus-grid-pdfs {
        grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
      }
    }
    html[data-nexus-grid="1"] .nexus-grid-pdfs > div {
      display: flex !important;
      flex-direction: column !important;
      align-items: stretch !important;
      justify-content: space-between !important;
      gap: 8px !important;
      padding: 10px !important;
      border-radius: 16px !important;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.1)) !important;
      background: rgba(255, 255, 255, 0.03) !important;
      border-top-width: 1px !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-pdfs > div > button:first-child {
      flex-direction: column !important;
      align-items: stretch !important;
      gap: 8px !important;
      width: 100% !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-pdfs > div > button:first-child > div:first-child {
      width: 100% !important;
      height: 118px !important;
      border-radius: 10px !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-pdfs > div > div:last-child {
      justify-content: flex-end !important;
      border-top: 1px solid rgba(255, 255, 255, 0.06) !important;
      padding-top: 4px !important;
    }

    /* Internal Files & Folders Grid */
    html[data-nexus-grid="1"] .nexus-grid-files,
    html[data-nexus-grid="1"] .nexus-grid-files-group {
      display: grid !important;
      grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
      gap: 10px !important;
      padding: 12px !important;
    }
    @media (min-width: 768px) {
      html[data-nexus-grid="1"] .nexus-grid-files,
      html[data-nexus-grid="1"] .nexus-grid-files-group {
        grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
      }
    }
    @media (min-width: 1280px) {
      html[data-nexus-grid="1"] .nexus-grid-files,
      html[data-nexus-grid="1"] .nexus-grid-files-group {
        grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
      }
    }
    html[data-nexus-grid="1"] .nexus-grid-files > .nexus-grid-files-group {
      grid-column: 1 / -1 !important;
      padding: 4px 0 8px !important;
      border-top-width: 0 !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-files-group > button:first-child {
      grid-column: 1 / -1 !important;
      border-radius: 12px !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-files > div.lightweight-row,
    html[data-nexus-grid="1"] .nexus-grid-files-group > div.lightweight-row {
      position: relative !important;
      display: grid !important;
      grid-template-columns: minmax(0, 1fr) auto !important;
      grid-template-rows: auto auto !important;
      align-items: center !important;
      gap: 6px !important;
      min-height: 0 !important;
      padding: 10px !important;
      border-radius: 16px !important;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.1)) !important;
      background: rgba(255, 255, 255, 0.03) !important;
      border-top-width: 1px !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-files > div.lightweight-row > [data-pick-rail="true"],
    html[data-nexus-grid="1"] .nexus-grid-files-group > div.lightweight-row > [data-pick-rail="true"] {
      position: absolute !important;
      top: 8px !important;
      left: 8px !important;
      z-index: 6 !important;
      width: 34px !important;
      height: 34px !important;
      background: rgba(0, 0, 0, 0.7) !important;
      border-radius: 10px !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-files > div.lightweight-row > button:not([data-no-longpress]),
    html[data-nexus-grid="1"] .nexus-grid-files-group > div.lightweight-row > button:not([data-no-longpress]) {
      grid-column: 1 / -1 !important;
      grid-row: 1 !important;
      flex-direction: column !important;
      align-items: stretch !important;
      gap: 8px !important;
      padding: 0 !important;
      width: 100% !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-files > div.lightweight-row > button:not([data-no-longpress]) > div:first-child,
    html[data-nexus-grid="1"] .nexus-grid-files-group > div.lightweight-row > button:not([data-no-longpress]) > div:first-child {
      width: 100% !important;
      height: 84px !important;
      border-radius: 12px !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-files > div.lightweight-row > button:not([data-no-longpress]) > svg:first-child,
    html[data-nexus-grid="1"] .nexus-grid-files-group > div.lightweight-row > button:not([data-no-longpress]) > svg:first-child {
      width: 36px !important;
      height: 36px !important;
      margin: 20px auto 16px !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-files > div.lightweight-row > button:not([data-no-longpress]) > div:nth-child(2),
    html[data-nexus-grid="1"] .nexus-grid-files-group > div.lightweight-row > button:not([data-no-longpress]) > div:nth-child(2) {
      width: 100% !important;
      flex: 0 0 auto !important;
      min-width: 0 !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-files > div.lightweight-row > button[data-no-longpress="true"],
    html[data-nexus-grid="1"] .nexus-grid-files-group > div.lightweight-row > button[data-no-longpress="true"] {
      grid-column: 1 / -1 !important;
      grid-row: 2 !important;
      justify-self: end !important;
      min-height: 32px !important;
      min-width: 32px !important;
      height: 32px !important;
      width: 32px !important;
    }
    html[data-nexus-grid="1"] .nexus-grid-files > div.lightweight-row > div.flex.shrink-0 {
      grid-column: 1 / -1 !important;
      grid-row: 2 !important;
      justify-content: flex-end !important;
    }
  `;
  document.head.appendChild(st);
}

export function initGridView(): boolean {
  if (typeof window === 'undefined') return false;
  ensureGridStyles();
  if (!initialized) {
    initialized = true;
    gridEnabled = readStoredGridState();
    applyGridAttribute(gridEnabled);
  }
  return gridEnabled;
}

export function isGridViewActive(): boolean {
  if (!initialized) initGridView();
  return gridEnabled;
}

export function toggleGridView(onToast?: (msg: string) => void): boolean {
  if (!initialized) initGridView();
  gridEnabled = !gridEnabled;
  saveGridState(gridEnabled);
  applyGridAttribute(gridEnabled);
  syncAllButtons();
  onToast?.(gridEnabled ? 'Grid view enabled' : 'List view enabled');
  return gridEnabled;
}

export function mountGridViewButton(
  host: HTMLElement | null,
  variant: 'header' | 'box' = 'header',
  onToast?: (msg: string) => void,
): void {
  if (!host || typeof document === 'undefined') return;
  initGridView();

  const existing = host.querySelector<HTMLButtonElement>('button[data-nexus-grid-btn="1"]');
  if (existing) {
    existing.setAttribute('data-variant', variant);
    syncButtonAppearance(existing);
    mountedButtons.add(existing);
    return;
  }

  host.innerHTML = '';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'nexus-grid-toggle-btn';
  btn.setAttribute('data-nexus-grid-btn', '1');
  btn.setAttribute('data-variant', variant);
  btn.setAttribute('aria-label', 'Toggle grid view');
  btn.appendChild(createGridIconSvg());
  syncButtonAppearance(btn);

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleGridView(onToast);
  });

  mountedButtons.add(btn);
  host.appendChild(btn);
}
