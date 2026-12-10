/**
 * Custom Letter & Text Color Engine for NEXUS #1
 * Lets users customize the color and brightness of all primary & secondary text
 * across the player, library hub, lists, and studio modals in real time.
 */

export interface LetterThemeConfig {
  hex: string;
  intensity: number; // 0.55 .. 1.00 (primary letter brightness)
  mutedRatio: number; // 0.45 .. 0.90 (secondary/subtitle opacity relative to hex)
}

const STORAGE_KEY = 'nexus_letter_theme_v1';
const DEFAULT_CONFIG: LetterThemeConfig = {
  hex: '#ffffff',
  intensity: 0.96,
  mutedRatio: 0.68,
};

const PRESET_COLORS: Array<{ name: string; hex: string }> = [
  { name: 'Pure White', hex: '#ffffff' },
  { name: 'Warm Ivory', hex: '#fef3c7' },
  { name: 'Ice Cyan', hex: '#67e8f9' },
  { name: 'Sky Blue', hex: '#93c5fd' },
  { name: 'Soft Violet', hex: '#c084fc' },
  { name: 'Mint Green', hex: '#6ee7b7' },
  { name: 'Gold Amber', hex: '#fcd34d' },
  { name: 'Coral Rose', hex: '#fda4af' },
];

let currentConfig: LetterThemeConfig = loadLetterTheme();
let modalEl: HTMLDivElement | null = null;

function clamp(v: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, Math.round(v * 100) / 100));
}

function normalizeHex(raw: string): string {
  const s = String(raw || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^[0-9a-fA-F]{6}$/.test(s)) return `#${s.toLowerCase()}`;
  return DEFAULT_CONFIG.hex;
}

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = normalizeHex(hex).slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [
    Number.isFinite(r) ? r : 255,
    Number.isFinite(g) ? g : 255,
    Number.isFinite(b) ? b : 255,
  ];
}

export function loadLetterTheme(): LetterThemeConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_CONFIG };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw) as Partial<LetterThemeConfig>;
    return {
      hex: normalizeHex(parsed.hex || DEFAULT_CONFIG.hex),
      intensity: clamp(
        typeof parsed.intensity === 'number' ? parsed.intensity : DEFAULT_CONFIG.intensity,
        0.55,
        1.0,
        DEFAULT_CONFIG.intensity
      ),
      mutedRatio: clamp(
        typeof parsed.mutedRatio === 'number' ? parsed.mutedRatio : DEFAULT_CONFIG.mutedRatio,
        0.45,
        0.9,
        DEFAULT_CONFIG.mutedRatio
      ),
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function getLetterTheme(): LetterThemeConfig {
  return { ...currentConfig };
}

export function setLetterTheme(next: Partial<LetterThemeConfig>): LetterThemeConfig {
  currentConfig = {
    hex: next.hex !== undefined ? normalizeHex(next.hex) : currentConfig.hex,
    intensity:
      next.intensity !== undefined
        ? clamp(next.intensity, 0.55, 1.0, currentConfig.intensity)
        : currentConfig.intensity,
    mutedRatio:
      next.mutedRatio !== undefined
        ? clamp(next.mutedRatio, 0.45, 0.9, currentConfig.mutedRatio)
        : currentConfig.mutedRatio,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(currentConfig));
  } catch {
    // ignore storage errors
  }
  applyLetterTheme(currentConfig);
  return getLetterTheme();
}

export function resetLetterTheme(): LetterThemeConfig {
  return setLetterTheme({ ...DEFAULT_CONFIG });
}

export function applyLetterTheme(cfg: LetterThemeConfig = currentConfig): void {
  if (typeof document === 'undefined') return;
  const [r, g, b] = hexToRgbTuple(cfg.hex);
  const intensity = clamp(cfg.intensity, 0.55, 1.0, DEFAULT_CONFIG.intensity);
  const mutedRatio = clamp(cfg.mutedRatio, 0.45, 0.9, DEFAULT_CONFIG.mutedRatio);

  const primaryAlpha = +intensity.toFixed(3);
  const softAlpha = +Math.max(0.45, Math.min(0.95, intensity * ((mutedRatio + 0.94) / 2))).toFixed(3);
  const mutedAlpha = +Math.max(0.35, Math.min(0.9, intensity * mutedRatio)).toFixed(3);

  const root = document.documentElement;
  root.style.setProperty('--nexus-text-rgb', `${r}, ${g}, ${b}`);
  root.style.setProperty('--nexus-text-hex', cfg.hex);
  root.style.setProperty('--nexus-text-primary', `rgba(${r}, ${g}, ${b}, ${primaryAlpha})`);
  root.style.setProperty('--nexus-text-soft', `rgba(${r}, ${g}, ${b}, ${softAlpha})`);
  root.style.setProperty('--nexus-text-muted', `rgba(${r}, ${g}, ${b}, ${mutedAlpha})`);

  let styleEl = document.getElementById('nexus-letter-theme-overrides') as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'nexus-letter-theme-overrides';
    document.head.appendChild(styleEl);
  }

  const isCustom =
    cfg.hex !== DEFAULT_CONFIG.hex ||
    Math.abs(intensity - DEFAULT_CONFIG.intensity) > 0.01 ||
    Math.abs(mutedRatio - DEFAULT_CONFIG.mutedRatio) > 0.01;

  styleEl.textContent = isCustom
    ? `
      body,
      #root {
        color: var(--nexus-text-primary);
      }
      .text-white:not(.bg-white):not(.text-zinc-950):not([data-nexus-letter-keep]),
      .text-zinc-100:not(.bg-zinc-100):not(.text-zinc-950):not([data-nexus-letter-keep]),
      .text-zinc-200:not(.text-zinc-950):not([data-nexus-letter-keep]),
      .text-white\\/90:not(.text-zinc-950),
      .text-white\\/85:not(.text-zinc-950),
      .text-white\\/80:not(.text-zinc-950) {
        color: var(--nexus-text-primary) !important;
      }
      .text-zinc-300:not(.text-zinc-950),
      .text-zinc-300\\/85:not(.text-zinc-950),
      .text-zinc-300\\/80:not(.text-zinc-950),
      .text-white\\/75:not(.text-zinc-950) {
        color: var(--nexus-text-soft) !important;
      }
      .text-zinc-400:not(.text-zinc-950),
      .text-zinc-400\\/90:not(.text-zinc-950),
      .text-zinc-500:not(.text-zinc-950),
      .text-zinc-600:not(.text-zinc-950),
      .text-zinc-700:not(.text-zinc-950) {
        color: var(--nexus-text-muted) !important;
      }
      [style*="color: rgb(255, 255, 255)"]:not([data-nexus-letter-keep]),
      [style*="color:#ffffff"]:not([data-nexus-letter-keep]) {
        color: var(--nexus-text-primary) !important;
      }
      [style*="color: rgba(255, 255, 255, 0.72)"]:not([data-nexus-letter-keep]),
      [style*="color: rgba(255, 255, 255, 0.74)"]:not([data-nexus-letter-keep]) {
        color: var(--nexus-text-muted) !important;
      }
      .nh-page,
      .nh-page-title,
      .nh-tile-label,
      .nh-icon-box,
      .nh-header-title,
      .nh-row-title,
      .nh-empty-title,
      .nh-empty-cta,
      .nh-back-btn,
      .nh-btn,
      .nh-btn-primary,
      .nh-collapse-btn,
      .nh-icon-btn,
      .nh-seg-btn[data-active="true"],
      .nh-input,
      .nh-search-input,
      .nb-hero-title,
      .nb-url-input,
      .nb-site-chip,
      .na-stat-v,
      .na-chip,
      .na-msg,
      .na-msg-h,
      .na-msg strong,
      .nmp-wrap,
      .nmp-title,
      .nmp-row-title,
      .nmp-period-card[data-active="true"],
      .nmp-chip-btn[data-active="true"],
      .nmp-shuffle-btn,
      .nmp-search-input,
      .nmp-count-badge,
      .nmp-empty-title,
      .nud-backdrop,
      .nud-head-icon,
      .nud-title,
      .nud-close,
      .nud-input,
      .nud-btn:not(.nud-btn-primary),
      .nud-chip:not([data-active="true"]),
      .nud-format-item,
      .nud-badge,
      .nud-status,
      .nud-check,
      .nv2m-backdrop,
      .nv2m-head-icon,
      .nv2m-title,
      .nv2m-close,
      .nv2m-input,
      .nv2m-btn:not(.nv2m-btn-primary),
      .nv2m-lib-item,
      .nv2m-lib-name,
      .nv2m-seg-btn[data-active="true"] {
        color: var(--nexus-text-primary) !important;
      }
      .nh-tile-count,
      .nh-subheader-label,
      .nh-seg-btn:not([data-active="true"]),
      .nh-row-sub,
      .nh-empty-sub,
      .nb-hero-sub,
      .na-stat-k,
      .na-stat-s,
      .nmp-period-card:not([data-active="true"]),
      .nmp-period-sub,
      .nmp-stats-text,
      .nmp-stats-clock,
      .nmp-chip-btn:not([data-active="true"]),
      .nmp-search-box,
      .nmp-row-sub,
      .nmp-dur,
      .nmp-empty-sub,
      .nud-sub,
      .nud-label,
      .nv2m-subtitle,
      .nv2m-section-label,
      .nv2m-lib-meta,
      .nv2m-seg-btn:not([data-active="true"]),
      .nh-search-input::placeholder,
      .nb-url-input::placeholder,
      .nud-input::placeholder,
      .nv2m-input::placeholder {
        color: var(--nexus-text-muted) !important;
      }
    `
    : '';
}

export function initLetterTheme(): void {
  currentConfig = loadLetterTheme();
  applyLetterTheme(currentConfig);
}

export function openLetterColorModal(onUpdated?: (cfg: LetterThemeConfig) => void): void {
  if (typeof document === 'undefined') return;
  if (modalEl) {
    modalEl.remove();
    modalEl = null;
  }

  const overlay = document.createElement('div');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Letter Color');
  overlay.setAttribute('data-nexus-modal', 'true');
  overlay.setAttribute('data-nexus-letter-modal', 'true');
  overlay.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:92',
    'display:flex',
    'align-items:center',
    'justify-content:center',
    'padding:16px',
    'background:rgba(0,0,0,0.78)',
    'backdrop-filter:blur(18px)',
    '-webkit-backdrop-filter:blur(18px)',
    'font-family:"DM Sans",system-ui,-apple-system,sans-serif',
    'color:var(--nexus-text-primary, #f4f4f5)',
  ].join(';');

  const card = document.createElement('div');
  card.style.cssText = [
    'width:100%',
    'max-width:430px',
    'max-height:min(90dvh, 720px)',
    'overflow-y:auto',
    'border-radius:22px',
    'border:1px solid var(--nexus-line-strong, rgba(255,255,255,0.2))',
    'background:rgba(12,12,16,0.96)',
    'padding:20px',
    'box-shadow:0 24px 60px rgba(0,0,0,0.65)',
    'display:flex',
    'flex-direction:column',
    'gap:16px',
  ].join(';');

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

  // Header
  const head = document.createElement('div');
  head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;';
  const titleWrap = document.createElement('div');
  const title = document.createElement('h2');
  title.style.cssText = 'margin:0;font-size:17px;font-weight:700;color:var(--nexus-text-primary, #ffffff);';
  title.textContent = 'Letter Color';
  const sub = document.createElement('p');
  sub.style.cssText = 'margin:2px 0 0;font-size:12px;color:var(--nexus-text-muted, rgba(161,161,170,0.9));';
  sub.textContent = 'Customize all song titles, artists, labels, and UI letters';
  titleWrap.appendChild(title);
  titleWrap.appendChild(sub);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close letter color studio');
  closeBtn.style.cssText =
    'min-width:40px;min-height:40px;border-radius:9999px;border:1px solid var(--nexus-line-mid, rgba(255,255,255,0.14));background:rgba(255,255,255,0.06);color:var(--nexus-text-primary, #ffffff);font-size:18px;cursor:pointer;display:flex;align-items:center;justify-content:center;';
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });
  head.appendChild(titleWrap);
  head.appendChild(closeBtn);
  card.appendChild(head);

  // Live Typography Preview Box
  const preview = document.createElement('div');
  preview.style.cssText =
    'border-radius:16px;border:1px solid var(--nexus-line-strong, rgba(255,255,255,0.18));background:rgba(255,255,255,0.035);padding:14px;display:flex;flex-direction:column;gap:8px;';

  const pTop = document.createElement('div');
  pTop.style.cssText =
    'display:flex;justify-content:space-between;align-items:center;padding-bottom:8px;border-bottom:1px solid var(--nexus-line-soft, rgba(255,255,255,0.1));font-size:12px;font-weight:600;';
  const pTopLbl = document.createElement('span');
  pTopLbl.style.color = 'var(--nexus-text-primary, #ffffff)';
  pTopLbl.textContent = 'Live Letter Preview';
  const pTag = document.createElement('span');
  pTag.style.cssText =
    'font-family:monospace;font-variant-numeric:tabular-nums;color:var(--nexus-text-muted, rgba(212,212,216,0.85));';
  pTop.appendChild(pTopLbl);
  pTop.appendChild(pTag);

  const samplePrimary = document.createElement('div');
  samplePrimary.style.cssText =
    'font-size:15.5px;font-weight:700;letter-spacing:-0.01em;color:var(--nexus-text-primary, #ffffff);';
  samplePrimary.textContent = 'Midnight Drive — Symphony No. 9';

  const sampleSoft = document.createElement('div');
  sampleSoft.style.cssText = 'font-size:13px;font-weight:500;color:var(--nexus-text-soft, rgba(244,244,245,0.82));';
  sampleSoft.textContent = 'Library · Audio Player · Saved Videos';

  const sampleMuted = document.createElement('div');
  sampleMuted.style.cssText =
    'font-size:12px;font-variant-numeric:tabular-nums;color:var(--nexus-text-muted, rgba(161,161,170,0.85));';
  sampleMuted.textContent = '03:45 · 320 kbps · 1080p HD';

  preview.appendChild(pTop);
  preview.appendChild(samplePrimary);
  preview.appendChild(sampleSoft);
  preview.appendChild(sampleMuted);
  card.appendChild(preview);

  // Preset Swatches
  const presetLabel = document.createElement('div');
  presetLabel.style.cssText =
    'font-size:11.5px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:var(--nexus-text-muted, rgba(161,161,170,0.85));';
  presetLabel.textContent = 'Letter Color Presets';
  card.appendChild(presetLabel);

  const presetGrid = document.createElement('div');
  presetGrid.style.cssText = 'display:grid;grid-template-columns:repeat(4,1fr);gap:8px;';
  const swatchBtns: Array<{ hex: string; btn: HTMLButtonElement }> = [];

  for (const p of PRESET_COLORS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.cssText =
      'min-height:48px;border-radius:12px;border:1px solid var(--nexus-line-mid, rgba(255,255,255,0.14));background:rgba(255,255,255,0.04);color:var(--nexus-text-primary, #f4f4f5);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:6px 4px;cursor:pointer;font-size:11px;';
    const dot = document.createElement('span');
    dot.style.cssText = `width:18px;height:18px;border-radius:9999px;background:${p.hex};border:1px solid rgba(255,255,255,0.35);display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:#09090b;`;
    dot.textContent = 'A';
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
  colorPicker.setAttribute('aria-label', 'Pick custom letter color');
  colorPicker.style.cssText =
    'width:48px;height:44px;border-radius:10px;border:1px solid var(--nexus-line-mid, rgba(255,255,255,0.16));background:transparent;padding:2px;cursor:pointer;';

  const hexInput = document.createElement('input');
  hexInput.type = 'text';
  hexInput.value = currentConfig.hex;
  hexInput.maxLength = 7;
  hexInput.placeholder = '#67e8f9';
  hexInput.setAttribute('aria-label', 'Hex letter color code');
  hexInput.style.cssText =
    'flex:1;min-height:44px;border-radius:10px;border:1px solid var(--nexus-line-mid, rgba(255,255,255,0.16));background:rgba(0,0,0,0.35);color:var(--nexus-text-primary, #ffffff);padding:0 12px;font-family:monospace;font-size:13.5px;outline:none;';

  customRow.appendChild(colorPicker);
  customRow.appendChild(hexInput);
  card.appendChild(customRow);

  // Primary Letter Brightness Slider
  const intWrap = document.createElement('div');
  intWrap.style.cssText = 'display:flex;flex-direction:column;gap:6px;';
  const intHead = document.createElement('div');
  intHead.style.cssText =
    'display:flex;justify-content:space-between;font-size:12px;color:var(--nexus-text-soft, rgba(212,212,216,0.9));';
  const intTitle = document.createElement('span');
  intTitle.textContent = 'Primary Letter Brightness';
  const intVal = document.createElement('span');
  intVal.style.cssText = 'font-family:monospace;font-variant-numeric:tabular-nums;';
  intHead.appendChild(intTitle);
  intHead.appendChild(intVal);

  const intSlider = document.createElement('input');
  intSlider.type = 'range';
  intSlider.min = '55';
  intSlider.max = '100';
  intSlider.step = '1';
  intSlider.value = String(Math.round(currentConfig.intensity * 100));
  intSlider.setAttribute('aria-label', 'Primary letter brightness');
  intSlider.style.cssText = 'width:100%;accent-color:#ffffff;cursor:pointer;';

  intWrap.appendChild(intHead);
  intWrap.appendChild(intSlider);
  card.appendChild(intWrap);

  // Secondary Metadata Contrast Slider
  const mutedWrap = document.createElement('div');
  mutedWrap.style.cssText = 'display:flex;flex-direction:column;gap:6px;';
  const mutedHead = document.createElement('div');
  mutedHead.style.cssText =
    'display:flex;justify-content:space-between;font-size:12px;color:var(--nexus-text-soft, rgba(212,212,216,0.9));';
  const mutedTitle = document.createElement('span');
  mutedTitle.textContent = 'Subtitle & Label Softness';
  const mutedVal = document.createElement('span');
  mutedVal.style.cssText = 'font-family:monospace;font-variant-numeric:tabular-nums;';
  mutedHead.appendChild(mutedTitle);
  mutedHead.appendChild(mutedVal);

  const mutedSlider = document.createElement('input');
  mutedSlider.type = 'range';
  mutedSlider.min = '45';
  mutedSlider.max = '90';
  mutedSlider.step = '1';
  mutedSlider.value = String(Math.round(currentConfig.mutedRatio * 100));
  mutedSlider.setAttribute('aria-label', 'Subtitle and label softness');
  mutedSlider.style.cssText = 'width:100%;accent-color:#ffffff;cursor:pointer;';

  mutedWrap.appendChild(mutedHead);
  mutedWrap.appendChild(mutedSlider);
  card.appendChild(mutedWrap);

  const syncControls = (cfg: LetterThemeConfig) => {
    colorPicker.value = cfg.hex;
    hexInput.value = cfg.hex;
    intSlider.value = String(Math.round(cfg.intensity * 100));
    intSlider.style.accentColor = cfg.hex;
    mutedSlider.value = String(Math.round(cfg.mutedRatio * 100));
    mutedSlider.style.accentColor = cfg.hex;
    intVal.textContent = `${Math.round(cfg.intensity * 100)}%`;
    mutedVal.textContent = `${Math.round(cfg.mutedRatio * 100)}%`;
    pTag.textContent = `${cfg.hex.toUpperCase()} · ${Math.round(cfg.intensity * 100)}%`;
    for (const s of swatchBtns) {
      const active = s.hex === cfg.hex;
      s.btn.style.borderColor = active ? cfg.hex : 'var(--nexus-line-mid, rgba(255,255,255,0.14))';
      s.btn.style.background = active ? 'rgba(255,255,255,0.11)' : 'rgba(255,255,255,0.04)';
    }
    onUpdated?.(cfg);
  };

  for (const s of swatchBtns) {
    s.btn.addEventListener('click', () => {
      syncControls(setLetterTheme({ hex: s.hex }));
    });
  }

  colorPicker.addEventListener('input', () => {
    syncControls(setLetterTheme({ hex: colorPicker.value }));
  });

  hexInput.addEventListener('input', () => {
    const val = hexInput.value.trim();
    if (/^#?[0-9a-fA-F]{6}$/.test(val)) {
      syncControls(setLetterTheme({ hex: val }));
    }
  });

  intSlider.addEventListener('input', () => {
    syncControls(setLetterTheme({ intensity: Number(intSlider.value) / 100 }));
  });

  mutedSlider.addEventListener('input', () => {
    syncControls(setLetterTheme({ mutedRatio: Number(mutedSlider.value) / 100 }));
  });

  // Footer Actions
  const foot = document.createElement('div');
  foot.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:4px;';

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.style.cssText =
    'min-height:44px;padding:0 16px;border-radius:12px;border:1px solid var(--nexus-line-mid, rgba(255,255,255,0.16));background:rgba(255,255,255,0.04);color:var(--nexus-text-primary, #e4e4e7);font-size:13px;cursor:pointer;';
  resetBtn.textContent = 'Reset Default';
  resetBtn.addEventListener('click', () => {
    syncControls(resetLetterTheme());
  });

  const doneBtn = document.createElement('button');
  doneBtn.type = 'button';
  doneBtn.style.cssText =
    'min-height:44px;padding:0 22px;border-radius:12px;border:1px solid var(--nexus-line-strong, rgba(255,255,255,0.26));background:rgba(255,255,255,0.14);color:var(--nexus-text-primary, #ffffff);font-size:13.5px;font-weight:600;cursor:pointer;';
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
