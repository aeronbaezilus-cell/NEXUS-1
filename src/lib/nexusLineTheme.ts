/**
 * Custom Transparent Line & Border Color Engine for NEXUS #1
 * Lets users customize the color and opacity of all transparent glass borders,
 * divider lines, card outlines, and tab separators in real time.
 */

export interface LineThemeConfig {
  hex: string;
  alpha: number; // 0.06 .. 0.65
}

const STORAGE_KEY = 'nexus_line_theme_v1';
const DEFAULT_CONFIG: LineThemeConfig = { hex: '#ffffff', alpha: 0.14 };

const PRESET_COLORS: Array<{ name: string; hex: string }> = [
  { name: 'Frost White', hex: '#ffffff' },
  { name: 'Violet', hex: '#a855f7' },
  { name: 'Cyan', hex: '#22d3ee' },
  { name: 'Emerald', hex: '#10b981' },
  { name: 'Amber', hex: '#f59e0b' },
  { name: 'Rose', hex: '#f43f5e' },
  { name: 'Cobalt', hex: '#3b82f6' },
  { name: 'Silver', hex: '#94a3b8' },
];

let currentConfig: LineThemeConfig = loadLineTheme();
let modalEl: HTMLDivElement | null = null;

function clampAlpha(v: number): number {
  if (!Number.isFinite(v)) return DEFAULT_CONFIG.alpha;
  return Math.max(0.06, Math.min(0.65, Math.round(v * 100) / 100));
}

function normalizeHex(raw: string): string {
  const s = String(raw || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^[0-9a-fA-F]{6}$/.test(s)) return `#${s.toLowerCase()}`;
  return DEFAULT_CONFIG.hex;
}

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = normalizeHex(hex).slice(1);
  const r = parseInt(clean.slice(0, 2), 16) || 255;
  const g = parseInt(clean.slice(2, 4), 16) || 255;
  const b = parseInt(clean.slice(4, 6), 16) || 255;
  return [r, g, b];
}

export function loadLineTheme(): LineThemeConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_CONFIG };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw) as Partial<LineThemeConfig>;
    return {
      hex: normalizeHex(parsed.hex || DEFAULT_CONFIG.hex),
      alpha: clampAlpha(typeof parsed.alpha === 'number' ? parsed.alpha : DEFAULT_CONFIG.alpha),
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function getLineTheme(): LineThemeConfig {
  return { ...currentConfig };
}

export function setLineTheme(next: Partial<LineThemeConfig>): LineThemeConfig {
  currentConfig = {
    hex: next.hex !== undefined ? normalizeHex(next.hex) : currentConfig.hex,
    alpha: next.alpha !== undefined ? clampAlpha(next.alpha) : currentConfig.alpha,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(currentConfig));
  } catch {
    // ignore storage errors
  }
  applyLineTheme(currentConfig);
  return getLineTheme();
}

export function resetLineTheme(): LineThemeConfig {
  return setLineTheme({ ...DEFAULT_CONFIG });
}

export function applyLineTheme(cfg: LineThemeConfig = currentConfig): void {
  if (typeof document === 'undefined') return;
  const [r, g, b] = hexToRgbTuple(cfg.hex);
  const a = clampAlpha(cfg.alpha);
  const root = document.documentElement;

  const soft = Math.max(0.04, Math.min(0.45, +(a * 0.65).toFixed(3)));
  const mid = +a.toFixed(3);
  const strong = Math.min(0.85, +(a * 1.75).toFixed(3));
  const active = Math.min(1, +(a * 2.5).toFixed(3));

  root.style.setProperty('--nexus-line-rgb', `${r}, ${g}, ${b}`);
  root.style.setProperty('--nexus-line-hex', cfg.hex);
  root.style.setProperty('--nexus-line-soft', `rgba(${r}, ${g}, ${b}, ${soft})`);
  root.style.setProperty('--nexus-line-mid', `rgba(${r}, ${g}, ${b}, ${mid})`);
  root.style.setProperty('--nexus-line-strong', `rgba(${r}, ${g}, ${b}, ${strong})`);
  root.style.setProperty('--nexus-line-active', `rgba(${r}, ${g}, ${b}, ${active})`);

  let styleEl = document.getElementById('nexus-line-theme-overrides') as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'nexus-line-theme-overrides';
    document.head.appendChild(styleEl);
  }

  const isCustom = cfg.hex !== DEFAULT_CONFIG.hex || Math.abs(a - DEFAULT_CONFIG.alpha) > 0.005;
  styleEl.textContent = isCustom
    ? `
      .border-white\\/5 { border-color: var(--nexus-line-soft) !important; }
      .border-white\\/10 { border-color: var(--nexus-line-mid) !important; }
      .border-white\\/15,
      .border-white\\/20,
      .border-white\\/25,
      .border-white\\/30 { border-color: var(--nexus-line-strong) !important; }
      .border-zinc-800,
      .border-zinc-800\\/70,
      .border-zinc-800\\/80,
      .border-zinc-800\\/90,
      .border-zinc-700,
      .border-zinc-700\\/70 { border-color: var(--nexus-line-mid) !important; }
      .divide-white\\/10 > :not(:last-child),
      .divide-zinc-800\\/80 > :not(:last-child) { border-color: var(--nexus-line-soft) !important; }
    `
    : '';
}

export function initLineTheme(): void {
  currentConfig = loadLineTheme();
  applyLineTheme(currentConfig);
}

export function openLineColorModal(onUpdated?: (cfg: LineThemeConfig) => void): void {
  if (typeof document === 'undefined') return;
  if (modalEl) {
    modalEl.remove();
    modalEl = null;
  }

  const overlay = document.createElement('div');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Transparent Lines Color');
  overlay.setAttribute('data-nexus-modal', 'true');
  overlay.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:90',
    'display:flex',
    'align-items:center',
    'justify-content:center',
    'padding:16px',
    'background:rgba(0,0,0,0.78)',
    'backdrop-filter:blur(18px)',
    '-webkit-backdrop-filter:blur(18px)',
    'font-family:"DM Sans",system-ui,-apple-system,sans-serif',
    'color:#f4f4f5',
  ].join(';');

  const card = document.createElement('div');
  card.style.cssText = [
    'width:100%',
    'max-width:420px',
    'border-radius:22px',
    'border:1px solid var(--nexus-line-strong, rgba(255,255,255,0.2))',
    'background:rgba(12,12,16,0.96)',
    'padding:20px',
    'box-shadow:0 24px 60px rgba(0,0,0,0.65)',
    'display:flex',
    'flex-direction:column',
    'gap:16px',
  ].join(';');

  // Header
  const head = document.createElement('div');
  head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;';
  const titleWrap = document.createElement('div');
  const title = document.createElement('h2');
  title.style.cssText = 'margin:0;font-size:17px;font-weight:700;color:#fff;';
  title.textContent = 'Transparent Lines Color';
  const sub = document.createElement('p');
  sub.style.cssText = 'margin:2px 0 0;font-size:12px;color:rgba(161,161,170,0.9);';
  sub.textContent = 'Customize all dividers, borders, and card lines';
  titleWrap.appendChild(title);
  titleWrap.appendChild(sub);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close line color studio');
  closeBtn.style.cssText =
    'width:38px;height:38px;border-radius:9999px;border:1px solid var(--nexus-line-mid, rgba(255,255,255,0.14));background:rgba(255,255,255,0.06);color:#fff;font-size:18px;cursor:pointer;display:flex;align-items:center;justify-content:center;';
  closeBtn.textContent = '×';
  let onKeyDown: ((ev: KeyboardEvent) => void) | null = null;
  const close = () => {
    if (onKeyDown) window.removeEventListener('keydown', onKeyDown);
    overlay.remove();
    if (modalEl === overlay) modalEl = null;
  };
  onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKeyDown);
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });
  head.appendChild(titleWrap);
  head.appendChild(closeBtn);
  card.appendChild(head);

  // Live Preview Box
  const preview = document.createElement('div');
  preview.style.cssText =
    'border-radius:16px;border:1px solid var(--nexus-line-strong);background:rgba(255,255,255,0.03);padding:12px;display:flex;flex-direction:column;gap:10px;';
  const pTop = document.createElement('div');
  pTop.style.cssText =
    'display:flex;justify-content:space-between;align-items:center;padding-bottom:8px;border-bottom:1px solid var(--nexus-line-mid);font-size:12px;font-weight:600;';
  pTop.innerHTML = '<span>Live Line Preview</span><span id="nl-preview-tag" style="font-family:monospace;opacity:0.85;"></span>';
  const pRow = document.createElement('div');
  pRow.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:8px;';
  for (const label of ['Card', 'Divider', 'Active']) {
    const box = document.createElement('div');
    box.style.cssText =
      label === 'Active'
        ? 'border-radius:10px;border:1px solid var(--nexus-line-active);padding:8px;text-align:center;font-size:11.5px;font-weight:600;background:rgba(255,255,255,0.05);'
        : 'border-radius:10px;border:1px solid var(--nexus-line-mid);padding:8px;text-align:center;font-size:11.5px;color:rgba(212,212,216,0.85);';
    box.textContent = label;
    pRow.appendChild(box);
  }
  preview.appendChild(pTop);
  preview.appendChild(pRow);
  card.appendChild(preview);

  // Preset Swatches
  const presetLabel = document.createElement('div');
  presetLabel.style.cssText = 'font-size:11.5px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:rgba(161,161,170,0.85);';
  presetLabel.textContent = 'Color Presets';
  card.appendChild(presetLabel);

  const presetGrid = document.createElement('div');
  presetGrid.style.cssText = 'display:grid;grid-template-columns:repeat(4,1fr);gap:8px;';
  const swatchBtns: Array<{ hex: string; btn: HTMLButtonElement }> = [];

  for (const p of PRESET_COLORS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.cssText =
      'min-height:44px;border-radius:12px;border:1px solid var(--nexus-line-mid);background:rgba(255,255,255,0.04);color:#f4f4f5;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:6px 4px;cursor:pointer;font-size:11px;';
    const dot = document.createElement('span');
    dot.style.cssText = `width:16px;height:16px;border-radius:9999px;background:${p.hex};border:1px solid rgba(255,255,255,0.35);`;
    const lbl = document.createElement('span');
    lbl.textContent = p.name;
    b.appendChild(dot);
    b.appendChild(lbl);
    presetGrid.appendChild(b);
    swatchBtns.push({ hex: p.hex, btn: b });
  }
  card.appendChild(presetGrid);

  // Custom Picker + Hex input
  const customRow = document.createElement('div');
  customRow.style.cssText = 'display:flex;align-items:center;gap:10px;';

  const colorPicker = document.createElement('input');
  colorPicker.type = 'color';
  colorPicker.value = currentConfig.hex;
  colorPicker.setAttribute('aria-label', 'Pick custom line color');
  colorPicker.style.cssText =
    'width:48px;height:42px;border-radius:10px;border:1px solid var(--nexus-line-mid);background:transparent;padding:2px;cursor:pointer;';

  const hexInput = document.createElement('input');
  hexInput.type = 'text';
  hexInput.value = currentConfig.hex;
  hexInput.maxLength = 7;
  hexInput.placeholder = '#a855f7';
  hexInput.style.cssText =
    'flex:1;min-height:42px;border-radius:10px;border:1px solid var(--nexus-line-mid);background:rgba(0,0,0,0.35);color:#fff;padding:0 12px;font-family:monospace;font-size:13.5px;outline:none;';

  customRow.appendChild(colorPicker);
  customRow.appendChild(hexInput);
  card.appendChild(customRow);

  // Opacity Slider
  const alphaWrap = document.createElement('div');
  alphaWrap.style.cssText = 'display:flex;flex-direction:column;gap:6px;';
  const alphaHead = document.createElement('div');
  alphaHead.style.cssText = 'display:flex;justify-content:space-between;font-size:12px;color:rgba(212,212,216,0.9);';
  const alphaVal = document.createElement('span');
  alphaVal.style.fontFamily = 'monospace';
  alphaHead.innerHTML = '<span>Line Transparency Intensity</span>';
  alphaHead.appendChild(alphaVal);

  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '6';
  slider.max = '65';
  slider.step = '1';
  slider.value = String(Math.round(currentConfig.alpha * 100));
  slider.style.cssText = 'width:100%;accent-color:#ffffff;cursor:pointer;';

  alphaWrap.appendChild(alphaHead);
  alphaWrap.appendChild(slider);
  card.appendChild(alphaWrap);

  // Sync UI helper
  const syncControls = (cfg: LineThemeConfig) => {
    colorPicker.value = cfg.hex;
    hexInput.value = cfg.hex;
    slider.value = String(Math.round(cfg.alpha * 100));
    slider.style.accentColor = cfg.hex;
    alphaVal.textContent = `${Math.round(cfg.alpha * 100)}%`;
    const tag = preview.querySelector('#nl-preview-tag');
    if (tag) tag.textContent = `${cfg.hex.toUpperCase()} · ${Math.round(cfg.alpha * 100)}%`;
    for (const s of swatchBtns) {
      const active = s.hex === cfg.hex;
      s.btn.style.borderColor = active ? cfg.hex : 'var(--nexus-line-mid)';
      s.btn.style.background = active ? 'rgba(255,255,255,0.11)' : 'rgba(255,255,255,0.04)';
    }
    onUpdated?.(cfg);
  };

  for (const s of swatchBtns) {
    s.btn.addEventListener('click', () => {
      syncControls(setLineTheme({ hex: s.hex }));
    });
  }

  colorPicker.addEventListener('input', () => {
    syncControls(setLineTheme({ hex: colorPicker.value }));
  });

  hexInput.addEventListener('input', () => {
    const val = hexInput.value.trim();
    if (/^#?[0-9a-fA-F]{6}$/.test(val)) {
      syncControls(setLineTheme({ hex: val }));
    }
  });

  slider.addEventListener('input', () => {
    const alpha = Number(slider.value) / 100;
    syncControls(setLineTheme({ alpha }));
  });

  // Footer Actions
  const foot = document.createElement('div');
  foot.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:4px;';

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.style.cssText =
    'min-height:40px;padding:0 14px;border-radius:12px;border:1px solid var(--nexus-line-mid);background:rgba(255,255,255,0.04);color:#e4e4e7;font-size:13px;cursor:pointer;';
  resetBtn.textContent = 'Reset Default';
  resetBtn.addEventListener('click', () => {
    syncControls(resetLineTheme());
  });

  const doneBtn = document.createElement('button');
  doneBtn.type = 'button';
  doneBtn.style.cssText =
    'min-height:40px;padding:0 20px;border-radius:12px;border:1px solid var(--nexus-line-strong);background:rgba(255,255,255,0.14);color:#ffffff;font-size:13.5px;font-weight:600;cursor:pointer;';
  doneBtn.textContent = 'Done';
  doneBtn.addEventListener('click', close);

  foot.appendChild(resetBtn);
  foot.appendChild(doneBtn);
  card.appendChild(foot);

  syncControls(currentConfig);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  modalEl = overlay;
}
