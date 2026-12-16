/**
 * DIY Theme Studio & Original Default Reset Engine for NEXUS #1
 * Lets users switch between the Original clean player aesthetic ("Default"),
 * the Cyber-HUD NEXUS #1 preset, curated DIY themes, or mix-and-match custom
 * colors, logo styles, backdrops, and HUD frames in real time.
 */

export type DiyThemeMode = 'default' | 'cyber' | 'diy';
export type DiyLogoStyle = 'orig' | 'cyber';
export type DiyBackdropStyle = 'dark' | 'grid' | 'obsidian';

export interface DiyThemeConfig {
  mode: DiyThemeMode;
  presetId: string;
  label: string;
  logoStyle: DiyLogoStyle;
  backdropStyle: DiyBackdropStyle;
  primaryHex: string;
  secondaryHex: string;
  tertiaryHex: string;
  glowStrength: number; // 0 .. 1.4
  hudRows: boolean;
  hudTabs: boolean;
  hudConsole: boolean;
  hudSettings: boolean;
}

export interface DiyPreset {
  id: string;
  name: string;
  desc: string;
  config: DiyThemeConfig;
}

const STORAGE_KEY = 'nexus_diy_theme_v1';

export const DEFAULT_DIY_THEME: DiyThemeConfig = {
  mode: 'default',
  presetId: 'default',
  label: 'Original Default',
  logoStyle: 'orig',
  backdropStyle: 'dark',
  primaryHex: '#f97316',
  secondaryHex: '#a1a1aa',
  tertiaryHex: '#fb7185',
  glowStrength: 0.7,
  hudRows: false,
  hudTabs: false,
  hudConsole: false,
  hudSettings: false,
};

export const CYBER_HUD_PRESET: DiyThemeConfig = {
  mode: 'cyber',
  presetId: 'cyber',
  label: 'Cyber HUD',
  logoStyle: 'cyber',
  backdropStyle: 'grid',
  primaryHex: '#ffe600',
  secondaryHex: '#22d3ee',
  tertiaryHex: '#ff2a85',
  glowStrength: 1.0,
  hudRows: true,
  hudTabs: true,
  hudConsole: true,
  hudSettings: true,
};

export const DIY_PRESETS: DiyPreset[] = [
  {
    id: 'default',
    name: 'Original Default',
    desc: 'Classic clean dark player',
    config: { ...DEFAULT_DIY_THEME },
  },
  {
    id: 'cyber',
    name: 'Cyber HUD',
    desc: 'Gold, Cyan & Glitch Neon',
    config: { ...CYBER_HUD_PRESET },
  },
  {
    id: 'mecha-violet',
    name: 'Mecha Violet',
    desc: 'Violet, Sky & Crimson trim',
    config: {
      mode: 'diy',
      presetId: 'mecha-violet',
      label: 'Mecha Violet',
      logoStyle: 'cyber',
      backdropStyle: 'grid',
      primaryHex: '#c084fc',
      secondaryHex: '#38bdf8',
      tertiaryHex: '#f43f5e',
      glowStrength: 1.0,
      hudRows: true,
      hudTabs: true,
      hudConsole: true,
      hudSettings: true,
    },
  },
  {
    id: 'crimson-matrix',
    name: 'Crimson Matrix',
    desc: 'Redline, Amber & Ice Cyan',
    config: {
      mode: 'diy',
      presetId: 'crimson-matrix',
      label: 'Crimson Matrix',
      logoStyle: 'cyber',
      backdropStyle: 'grid',
      primaryHex: '#ff3366',
      secondaryHex: '#fbbf24',
      tertiaryHex: '#22d3ee',
      glowStrength: 1.05,
      hudRows: true,
      hudTabs: true,
      hudConsole: true,
      hudSettings: true,
    },
  },
  {
    id: 'neon-emerald',
    name: 'Neon Emerald',
    desc: 'Mint, Cyan & Solar Gold',
    config: {
      mode: 'diy',
      presetId: 'neon-emerald',
      label: 'Neon Emerald',
      logoStyle: 'cyber',
      backdropStyle: 'grid',
      primaryHex: '#34d399',
      secondaryHex: '#22d3ee',
      tertiaryHex: '#fde047',
      glowStrength: 0.95,
      hudRows: true,
      hudTabs: true,
      hudConsole: true,
      hudSettings: true,
    },
  },
  {
    id: 'classic-hud-mix',
    name: 'Clean + Song Rings',
    desc: 'Original shell + Cyber song frames',
    config: {
      mode: 'diy',
      presetId: 'classic-hud-mix',
      label: 'Clean + Rings',
      logoStyle: 'cyber',
      backdropStyle: 'dark',
      primaryHex: '#fb923c',
      secondaryHex: '#22d3ee',
      tertiaryHex: '#ff2a85',
      glowStrength: 0.85,
      hudRows: true,
      hudTabs: false,
      hudConsole: false,
      hudSettings: false,
    },
  },
];

let currentConfig: DiyThemeConfig = loadDiyTheme();
let modalEl: HTMLDivElement | null = null;

function normalizeHex(raw: string, fallback: string): string {
  const s = String(raw || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^[0-9a-fA-F]{6}$/.test(s)) return `#${s.toLowerCase()}`;
  return fallback;
}

function clamp(n: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n * 100) / 100));
}

function hexToRgb(hex: string, fallback = '#ffffff'): [number, number, number] {
  const clean = normalizeHex(hex, fallback).slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [
    Number.isFinite(r) ? r : 255,
    Number.isFinite(g) ? g : 255,
    Number.isFinite(b) ? b : 255,
  ];
}

function mixHex(hexA: string, hexB: string, ratioB: number): string {
  const [ar, ag, ab] = hexToRgb(hexA);
  const [br, bg, bb] = hexToRgb(hexB);
  const t = Math.max(0, Math.min(1, ratioB));
  const r = Math.round(ar * (1 - t) + br * t);
  const g = Math.round(ag * (1 - t) + bg * t);
  const b = Math.round(ab * (1 - t) + bb * t);
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

function contrastTextFor(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.56 ? '#09090b' : '#ffffff';
}

export function loadDiyTheme(): DiyThemeConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_DIY_THEME };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DIY_THEME };
    const p = JSON.parse(raw) as Partial<DiyThemeConfig>;
    const mode: DiyThemeMode =
      p.mode === 'cyber' || p.mode === 'diy' || p.mode === 'default' ? p.mode : 'default';
    return {
      mode,
      presetId: typeof p.presetId === 'string' && p.presetId ? p.presetId : mode,
      label: typeof p.label === 'string' && p.label ? p.label : mode === 'cyber' ? 'Cyber HUD' : mode === 'diy' ? 'Custom DIY' : 'Original Default',
      logoStyle: p.logoStyle === 'cyber' ? 'cyber' : 'orig',
      backdropStyle: p.backdropStyle === 'grid' || p.backdropStyle === 'obsidian' ? p.backdropStyle : 'dark',
      primaryHex: normalizeHex(p.primaryHex || '', DEFAULT_DIY_THEME.primaryHex),
      secondaryHex: normalizeHex(p.secondaryHex || '', DEFAULT_DIY_THEME.secondaryHex),
      tertiaryHex: normalizeHex(p.tertiaryHex || '', DEFAULT_DIY_THEME.tertiaryHex),
      glowStrength: clamp(typeof p.glowStrength === 'number' ? p.glowStrength : DEFAULT_DIY_THEME.glowStrength, 0, 1.4, 0.8),
      hudRows: Boolean(p.hudRows),
      hudTabs: Boolean(p.hudTabs),
      hudConsole: Boolean(p.hudConsole),
      hudSettings: Boolean(p.hudSettings),
    };
  } catch {
    return { ...DEFAULT_DIY_THEME };
  }
}

export function getDiyTheme(): DiyThemeConfig {
  return { ...currentConfig };
}

function saveDiyTheme(cfg: DiyThemeConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage errors
  }
}

export function setDiyTheme(next: Partial<DiyThemeConfig>): DiyThemeConfig {
  const merged: DiyThemeConfig = {
    ...currentConfig,
    ...next,
    primaryHex: next.primaryHex !== undefined ? normalizeHex(next.primaryHex, currentConfig.primaryHex) : currentConfig.primaryHex,
    secondaryHex: next.secondaryHex !== undefined ? normalizeHex(next.secondaryHex, currentConfig.secondaryHex) : currentConfig.secondaryHex,
    tertiaryHex: next.tertiaryHex !== undefined ? normalizeHex(next.tertiaryHex, currentConfig.tertiaryHex) : currentConfig.tertiaryHex,
    glowStrength: next.glowStrength !== undefined ? clamp(next.glowStrength, 0, 1.4, currentConfig.glowStrength) : currentConfig.glowStrength,
  };

  const anyHud =
    merged.hudRows ||
    merged.hudTabs ||
    merged.hudConsole ||
    merged.hudSettings ||
    merged.logoStyle === 'cyber' ||
    merged.backdropStyle === 'grid';

  if (next.mode === undefined) {
    if (!anyHud && merged.backdropStyle === 'dark' && merged.primaryHex === DEFAULT_DIY_THEME.primaryHex) {
      merged.mode = 'default';
      merged.presetId = 'default';
      merged.label = 'Original Default';
    } else {
      merged.mode = 'diy';
      merged.presetId = 'custom';
      merged.label = 'Custom DIY';
    }
  }

  currentConfig = merged;
  saveDiyTheme(currentConfig);
  applyDiyTheme(currentConfig);
  return getDiyTheme();
}

export function applyDiyPreset(presetId: string): DiyThemeConfig {
  const found = DIY_PRESETS.find((p) => p.id === presetId);
  currentConfig = found ? { ...found.config } : { ...DEFAULT_DIY_THEME };
  saveDiyTheme(currentConfig);
  applyDiyTheme(currentConfig);
  return getDiyTheme();
}

export function resetDefaultTheme(): DiyThemeConfig {
  currentConfig = { ...DEFAULT_DIY_THEME };
  saveDiyTheme(currentConfig);
  applyDiyTheme(currentConfig);
  return getDiyTheme();
}

export function applyDiyTheme(cfg: DiyThemeConfig = currentConfig): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const isDefault = cfg.mode === 'default';
  const hasCyberLook =
    !isDefault ||
    cfg.hudRows ||
    cfg.hudTabs ||
    cfg.hudConsole ||
    cfg.hudSettings ||
    cfg.logoStyle === 'cyber' ||
    cfg.backdropStyle === 'grid';

  root.setAttribute('data-nx-theme', cfg.mode);
  root.setAttribute('data-nx-preset', cfg.presetId);
  root.setAttribute('data-nx-hud', hasCyberLook ? 'on' : 'off');
  root.setAttribute('data-nx-logo', cfg.logoStyle);
  root.setAttribute('data-nx-bg', cfg.backdropStyle);
  root.setAttribute('data-nx-rows', cfg.hudRows ? 'on' : 'off');
  root.setAttribute('data-nx-tabs', cfg.hudTabs ? 'on' : 'off');
  root.setAttribute('data-nx-console', cfg.hudConsole ? 'on' : 'off');
  root.setAttribute('data-nx-ps', cfg.hudSettings ? 'on' : 'off');

  const c1 = cfg.primaryHex;
  const c1Hi = mixHex(c1, '#ffffff', 0.32);
  const c1Deep = mixHex(c1, '#000000', 0.22);
  const [c1r, c1g, c1b] = hexToRgb(c1);

  const c2 = cfg.secondaryHex;
  const c2Hi = mixHex(c2, '#ffffff', 0.36);
  const [c2r, c2g, c2b] = hexToRgb(c2);

  const c3 = cfg.tertiaryHex;
  const [c3r, c3g, c3b] = hexToRgb(c3);

  root.style.setProperty('--nx-c1', c1);
  root.style.setProperty('--nx-c1-hi', c1Hi);
  root.style.setProperty('--nx-c1-deep', c1Deep);
  root.style.setProperty('--nx-c1-rgb', `${c1r}, ${c1g}, ${c1b}`);

  root.style.setProperty('--nx-c2', c2);
  root.style.setProperty('--nx-c2-hi', c2Hi);
  root.style.setProperty('--nx-c2-rgb', `${c2r}, ${c2g}, ${c2b}`);

  root.style.setProperty('--nx-c3', c3);
  root.style.setProperty('--nx-c3-rgb', `${c3r}, ${c3g}, ${c3b}`);

  root.style.setProperty('--nx-glow', String(cfg.glowStrength));
  root.style.setProperty('--nx-c1-contrast', contrastTextFor(c1));

  // Dynamic Ow / kw palette CSS vars
  if (isDefault && cfg.backdropStyle === 'dark') {
    root.style.setProperty('--nx-ow-bg', '#16161b');
    root.style.setProperty('--nx-ow-bg2', '#0d0d11');
    root.style.setProperty('--nx-ow-mini', '#23232b');
    root.style.setProperty('--nx-ow-text', '#ffffff');
    root.style.setProperty('--nx-ow-muted', 'rgba(255, 255, 255, 0.72)');
    root.style.setProperty('--nx-ow-border', 'rgba(255, 255, 255, 0.14)');
    root.style.setProperty('--nx-ow-track-bg', 'rgba(255, 255, 255, 0.2)');
    root.style.setProperty('--nx-ow-track-fill', '#ffffff');
    root.style.setProperty('--nx-ow-pill', 'rgba(255, 255, 255, 0.12)');
    root.style.setProperty('--nx-kw-hdr', '#121216');
    root.style.setProperty('--nx-kw-nav', 'rgba(9, 9, 11, 0.95)');
    root.style.setProperty('--nx-kw-accent', '#f97316');
    root.style.setProperty('--nx-kw-accent-hi', '#fb923c');
    root.style.setProperty('--nx-kw-grad-from', '#f97316');
    root.style.setProperty('--nx-kw-grad-to', '#f59e0b');
    root.style.setProperty('--nx-kw-contrast', '#09090b');
    root.style.setProperty('--nx-kw-soft', 'rgba(245, 158, 11, 0.15)');
    root.style.setProperty('--nx-kw-row', 'rgba(245, 158, 11, 0.16)');
    root.style.setProperty('--nx-kw-border', 'rgba(245, 158, 11, 0.42)');
  } else {
    const isObsidian = cfg.backdropStyle === 'obsidian';
    const isDark = cfg.backdropStyle === 'dark';
    root.style.setProperty('--nx-ow-bg', isObsidian ? '#050508' : isDark ? '#141419' : '#060f17');
    root.style.setProperty('--nx-ow-bg2', isObsidian ? '#030305' : isDark ? '#0d0d11' : '#04090f');
    root.style.setProperty('--nx-ow-mini', isObsidian ? 'rgba(9, 9, 14, 0.96)' : isDark ? '#1e1e26' : 'rgba(6, 17, 27, 0.96)');
    root.style.setProperty('--nx-ow-text', '#f8fafc');
    root.style.setProperty('--nx-ow-muted', 'rgba(148, 163, 184, 0.92)');
    root.style.setProperty('--nx-ow-border', `rgba(${c2r}, ${c2g}, ${c2b}, 0.38)`);
    root.style.setProperty('--nx-ow-track-bg', `rgba(${c2r}, ${c2g}, ${c2b}, 0.22)`);
    root.style.setProperty('--nx-ow-track-fill', c1);
    root.style.setProperty('--nx-ow-pill', `rgba(${c2r}, ${c2g}, ${c2b}, 0.12)`);
    root.style.setProperty('--nx-kw-hdr', isObsidian ? 'rgba(5, 5, 8, 0.96)' : isDark ? '#121216' : 'rgba(6, 16, 26, 0.96)');
    root.style.setProperty('--nx-kw-nav', isObsidian ? 'rgba(4, 4, 7, 0.98)' : isDark ? 'rgba(9, 9, 11, 0.96)' : 'rgba(4, 11, 18, 0.98)');
    root.style.setProperty('--nx-kw-accent', c1);
    root.style.setProperty('--nx-kw-accent-hi', c1Hi);
    root.style.setProperty('--nx-kw-grad-from', c1Hi);
    root.style.setProperty('--nx-kw-grad-to', c1Deep);
    root.style.setProperty('--nx-kw-contrast', contrastTextFor(c1));
    root.style.setProperty('--nx-kw-soft', `rgba(${c1r}, ${c1g}, ${c1b}, 0.16)`);
    root.style.setProperty('--nx-kw-row', `rgba(${c1r}, ${c1g}, ${c1b}, 0.16)`);
    root.style.setProperty('--nx-kw-border', `rgba(${c1r}, ${c1g}, ${c1b}, 0.72)`);
  }

  // Update Now Playing theme vars depending on console HUD toggle
  if (cfg.hudConsole) {
    root.style.setProperty('--nx-np-title', c1Hi);
    root.style.setProperty('--nx-np-muted', c2);
    root.style.setProperty('--nx-np-accent', c1);
    root.style.setProperty('--nx-np-icon', c2);
    root.style.setProperty('--nx-np-fav-off', c2);
    root.style.setProperty('--nx-np-slash', c3);
    root.style.setProperty('--nx-np-bg', cfg.backdropStyle === 'obsidian' ? '#040407' : '#050a0f');
  } else {
    root.style.setProperty('--nx-np-title', '#ffffff');
    root.style.setProperty('--nx-np-muted', 'rgba(255, 255, 255, 0.72)');
    root.style.setProperty('--nx-np-accent', cfg.mode === 'default' ? '#fb923c' : c1Hi);
    root.style.setProperty('--nx-np-icon', 'rgba(255, 255, 255, 0.82)');
    root.style.setProperty('--nx-np-fav-off', 'rgba(255, 255, 255, 0.72)');
    root.style.setProperty('--nx-np-slash', '#f43f5e');
    root.style.setProperty('--nx-np-bg', cfg.backdropStyle === 'obsidian' ? '#050508' : '#16161b');
  }

  // Update browser theme-color meta tag
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute(
      'content',
      cfg.backdropStyle === 'grid' ? '#050a0f' : cfg.backdropStyle === 'obsidian' ? '#040406' : '#09090b'
    );
  }

  // Sync any mounted Player Settings theme labels
  document.querySelectorAll('[data-nx-theme-label]').forEach((el) => {
    el.textContent = cfg.label;
  });

  try {
    window.dispatchEvent(new CustomEvent('nexus:diy-theme-changed', { detail: cfg }));
  } catch {
    // ignore
  }
}

export function initDiyTheme(): void {
  currentConfig = loadDiyTheme();
  applyDiyTheme(currentConfig);
}

export function openDiyThemeModal(opts?: {
  onToast?: (msg: string) => void;
  onUpdated?: (cfg: DiyThemeConfig) => void;
}): void {
  if (typeof document === 'undefined') return;
  if (modalEl) {
    modalEl.remove();
    modalEl = null;
  }

  const overlay = document.createElement('div');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'DIY Themes');
  overlay.setAttribute('data-nexus-modal', 'true');
  overlay.setAttribute('data-nexus-diy-modal', 'true');
  overlay.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:94',
    'display:flex',
    'align-items:center',
    'justify-content:center',
    'padding:14px',
    'background:rgba(0,0,0,0.8)',
    'backdrop-filter:blur(16px)',
    '-webkit-backdrop-filter:blur(16px)',
    'font-family:"DM Sans",system-ui,-apple-system,sans-serif',
    'color:var(--nexus-text-primary, #f4f4f5)',
  ].join(';');

  const card = document.createElement('div');
  card.style.cssText = [
    'width:100%',
    'max-width:460px',
    'max-height:min(92dvh, 780px)',
    'overflow-y:auto',
    'border-radius:20px',
    'border:1px solid var(--nx-c2, rgba(255,255,255,0.18))',
    'background:rgba(12,13,18,0.97)',
    'padding:18px',
    'box-shadow:0 24px 64px rgba(0,0,0,0.75)',
    'display:flex',
    'flex-direction:column',
    'gap:14px',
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
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  // Header
  const head = document.createElement('div');
  head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;';
  const titleWrap = document.createElement('div');
  const title = document.createElement('h2');
  title.style.cssText = 'margin:0;font-size:17px;font-weight:700;color:#ffffff;';
  title.textContent = 'DIY Themes Studio';
  const sub = document.createElement('p');
  sub.style.cssText = 'margin:2px 0 0;font-size:12px;color:rgba(161,161,170,0.9);';
  sub.textContent = 'Switch presets, mix HUD parts, or reset back to default';
  titleWrap.appendChild(title);
  titleWrap.appendChild(sub);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close DIY Themes');
  closeBtn.style.cssText =
    'min-width:38px;min-height:38px;border-radius:9999px;border:1px solid rgba(255,255,255,0.16);background:rgba(255,255,255,0.06);color:#fff;font-size:18px;cursor:pointer;display:flex;align-items:center;justify-content:center;';
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', close);
  head.appendChild(titleWrap);
  head.appendChild(closeBtn);
  card.appendChild(head);

  // Live Preview Strip
  const preview = document.createElement('div');
  preview.style.cssText =
    'border-radius:14px;border:1px solid rgba(255,255,255,0.14);padding:12px;display:flex;align-items:center;justify-content:space-between;gap:12px;background:#09090b;';

  const prevLeft = document.createElement('div');
  prevLeft.style.cssText = 'display:flex;align-items:center;gap:10px;min-width:0;';
  const prevArt = document.createElement('div');
  prevArt.style.cssText =
    'width:40px;height:40px;flex-shrink:0;display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:800;';
  prevArt.textContent = '♪';
  const prevText = document.createElement('div');
  prevText.style.cssText = 'min-width:0;';
  const prevBrand = document.createElement('div');
  prevBrand.style.cssText = 'font-size:13px;font-weight:800;letter-spacing:0.04em;';
  prevBrand.textContent = 'NEXUS #1';
  const prevStatus = document.createElement('div');
  prevStatus.style.cssText = 'font-size:11px;font-family:monospace;opacity:0.85;margin-top:2px;';
  prevText.appendChild(prevBrand);
  prevText.appendChild(prevStatus);
  prevLeft.appendChild(prevArt);
  prevLeft.appendChild(prevText);

  const prevPill = document.createElement('span');
  prevPill.style.cssText =
    'padding:5px 10px;font-size:11px;font-weight:700;white-space:nowrap;flex-shrink:0;';
  prevPill.textContent = 'Songs';

  preview.appendChild(prevLeft);
  preview.appendChild(prevPill);
  card.appendChild(preview);

  const sectionLabel = (txt: string) => {
    const el = document.createElement('div');
    el.style.cssText =
      'font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.07em;color:rgba(161,161,170,0.9);';
    el.textContent = txt;
    return el;
  };

  // Presets Grid
  card.appendChild(sectionLabel('Theme Presets'));
  const presetGrid = document.createElement('div');
  presetGrid.style.cssText = 'display:grid;grid-template-columns:repeat(2,1fr);gap:8px;';
  const presetBtns: Array<{ id: string; btn: HTMLButtonElement; dot1: HTMLSpanElement; dot2: HTMLSpanElement }> = [];

  for (const p of DIY_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.style.cssText =
      'min-height:54px;border-radius:12px;border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.04);padding:8px 10px;text-align:left;cursor:pointer;display:flex;flex-direction:column;gap:4px;transition:all 120ms;';

    const top = document.createElement('div');
    top.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%;';
    const nm = document.createElement('span');
    nm.style.cssText = 'font-size:12.5px;font-weight:700;color:#ffffff;';
    nm.textContent = p.name;

    const dots = document.createElement('span');
    dots.style.cssText = 'display:inline-flex;align-items:center;gap:3px;';
    const dot1 = document.createElement('span');
    dot1.style.cssText = `width:9px;height:9px;border-radius:9999px;background:${p.config.primaryHex};`;
    const dot2 = document.createElement('span');
    dot2.style.cssText = `width:9px;height:9px;border-radius:9999px;background:${p.config.secondaryHex};`;
    dots.appendChild(dot1);
    dots.appendChild(dot2);
    top.appendChild(nm);
    top.appendChild(dots);

    const ds = document.createElement('span');
    ds.style.cssText = 'font-size:10.5px;color:rgba(161,161,170,0.9);line-height:1.25;';
    ds.textContent = p.desc;

    btn.appendChild(top);
    btn.appendChild(ds);
    presetGrid.appendChild(btn);
    presetBtns.push({ id: p.id, btn, dot1, dot2 });
  }
  card.appendChild(presetGrid);

  // Logo & Backdrop Selectors
  const rowSelectors = document.createElement('div');
  rowSelectors.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:10px;';

  const makeSegGroup = (label: string, items: Array<{ id: string; text: string }>, onPick: (id: string) => void) => {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;gap:6px;';
    wrap.appendChild(sectionLabel(label));
    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;gap:5px;';
    const btns: Array<{ id: string; btn: HTMLButtonElement }> = [];
    for (const it of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.style.cssText =
        'flex:1;min-height:36px;border-radius:10px;border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.04);color:#e4e4e7;font-size:11.5px;font-weight:600;cursor:pointer;padding:0 6px;';
      b.textContent = it.text;
      b.addEventListener('click', () => onPick(it.id));
      bar.appendChild(b);
      btns.push({ id: it.id, btn: b });
    }
    wrap.appendChild(bar);
    return { wrap, btns };
  };

  const logoSeg = makeSegGroup(
    'NEXUS #1 Logo',
    [
      { id: 'orig', text: 'Clean' },
      { id: 'cyber', text: 'Cyber' },
    ],
    (id) => syncControls(setDiyTheme({ logoStyle: id as DiyLogoStyle }))
  );

  const bgSeg = makeSegGroup(
    'Backdrop',
    [
      { id: 'dark', text: 'Dark' },
      { id: 'grid', text: 'Grid' },
      { id: 'obsidian', text: 'Deep' },
    ],
    (id) => syncControls(setDiyTheme({ backdropStyle: id as DiyBackdropStyle }))
  );

  rowSelectors.appendChild(logoSeg.wrap);
  rowSelectors.appendChild(bgSeg.wrap);
  card.appendChild(rowSelectors);

  // Mix & Match HUD Parts
  card.appendChild(sectionLabel('DIY Player Parts (Mix & Match)'));
  const togglesGrid = document.createElement('div');
  togglesGrid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:8px;';

  const toggleDefs: Array<{
    key: 'hudRows' | 'hudTabs' | 'hudConsole' | 'hudSettings';
    title: string;
    sub: string;
  }> = [
    { key: 'hudRows', title: 'Song Cover Rings', sub: 'Octagon art & scan row' },
    { key: 'hudTabs', title: 'Header & Tabs HUD', sub: 'PCB traces & brackets' },
    { key: 'hudConsole', title: 'Player & Seekbar HUD', sub: 'Diamond bar & console' },
    { key: 'hudSettings', title: 'Chamfer Settings', sub: 'Angled cards & tiles' },
  ];

  const toggleBtns: Array<{ key: 'hudRows' | 'hudTabs' | 'hudConsole' | 'hudSettings'; btn: HTMLButtonElement; stateEl: HTMLSpanElement }> = [];
  for (const td of toggleDefs) {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.cssText =
      'min-height:46px;border-radius:12px;border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.04);padding:7px 9px;text-align:left;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:6px;';
    const l = document.createElement('div');
    l.style.cssText = 'min-width:0;';
    const t1 = document.createElement('div');
    t1.style.cssText = 'font-size:11.5px;font-weight:700;color:#fff;';
    t1.textContent = td.title;
    const t2 = document.createElement('div');
    t2.style.cssText = 'font-size:10px;color:rgba(161,161,170,0.85);';
    t2.textContent = td.sub;
    l.appendChild(t1);
    l.appendChild(t2);

    const stateEl = document.createElement('span');
    stateEl.style.cssText = 'font-family:monospace;font-size:10px;font-weight:700;padding:2px 6px;border-radius:6px;';
    b.appendChild(l);
    b.appendChild(stateEl);
    b.addEventListener('click', () => {
      syncControls(setDiyTheme({ [td.key]: !currentConfig[td.key] }));
    });
    togglesGrid.appendChild(b);
    toggleBtns.push({ key: td.key, btn: b, stateEl });
  }
  card.appendChild(togglesGrid);

  // Color Trio
  card.appendChild(sectionLabel('DIY Accent Colors'));
  const colorRow = document.createElement('div');
  colorRow.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:8px;';

  const makeColorBox = (label: string, key: 'primaryHex' | 'secondaryHex' | 'tertiaryHex') => {
    const box = document.createElement('label');
    box.style.cssText =
      'border-radius:12px;border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.04);padding:8px;display:flex;flex-direction:column;gap:6px;cursor:pointer;';
    const top = document.createElement('div');
    top.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;';
    const nm = document.createElement('span');
    nm.style.cssText = 'font-size:11px;font-weight:600;color:#e4e4e7;';
    nm.textContent = label;
    const inp = document.createElement('input');
    inp.type = 'color';
    inp.style.cssText = 'width:26px;height:24px;border:none;background:transparent;padding:0;cursor:pointer;';
    const hexTxt = document.createElement('span');
    hexTxt.style.cssText = 'font-family:monospace;font-size:10.5px;color:rgba(161,161,170,0.9);';

    inp.addEventListener('input', () => {
      syncControls(setDiyTheme({ [key]: inp.value }));
    });
    top.appendChild(nm);
    top.appendChild(inp);
    box.appendChild(top);
    box.appendChild(hexTxt);
    return { box, inp, hexTxt };
  };

  const c1Box = makeColorBox('Primary', 'primaryHex');
  const c2Box = makeColorBox('HUD Trim', 'secondaryHex');
  const c3Box = makeColorBox('Slash', 'tertiaryHex');
  colorRow.appendChild(c1Box.box);
  colorRow.appendChild(c2Box.box);
  colorRow.appendChild(c3Box.box);
  card.appendChild(colorRow);

  // Glow Intensity
  const glowWrap = document.createElement('div');
  glowWrap.style.cssText = 'display:flex;flex-direction:column;gap:5px;';
  const glowHead = document.createElement('div');
  glowHead.style.cssText = 'display:flex;justify-content:space-between;font-size:11.5px;color:rgba(212,212,216,0.9);';
  const glowLbl = document.createElement('span');
  glowLbl.textContent = 'Neon Glow Intensity';
  const glowVal = document.createElement('span');
  glowVal.style.fontFamily = 'monospace';
  glowHead.appendChild(glowLbl);
  glowHead.appendChild(glowVal);

  const glowSlider = document.createElement('input');
  glowSlider.type = 'range';
  glowSlider.min = '0';
  glowSlider.max = '140';
  glowSlider.step = '5';
  glowSlider.style.cssText = 'width:100%;cursor:pointer;';
  glowSlider.addEventListener('input', () => {
    syncControls(setDiyTheme({ glowStrength: Number(glowSlider.value) / 100 }));
  });
  glowWrap.appendChild(glowHead);
  glowWrap.appendChild(glowSlider);
  card.appendChild(glowWrap);

  // Footer: Reset Default + Done
  const foot = document.createElement('div');
  foot.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:4px;border-top:1px solid rgba(255,255,255,0.1);';

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.style.cssText =
    'min-height:42px;padding:0 16px;border-radius:12px;border:1px solid rgba(255,255,255,0.18);background:rgba(255,255,255,0.06);color:#f4f4f5;font-size:13px;font-weight:600;cursor:pointer;';
  resetBtn.textContent = 'Reset Default';
  resetBtn.addEventListener('click', () => {
    const cfg = resetDefaultTheme();
    syncControls(cfg);
    opts?.onToast?.('Restored Original Default player theme');
  });

  const doneBtn = document.createElement('button');
  doneBtn.type = 'button';
  doneBtn.style.cssText =
    'min-height:42px;padding:0 22px;border-radius:12px;border:none;font-size:13.5px;font-weight:700;cursor:pointer;';
  doneBtn.textContent = 'Done';
  doneBtn.addEventListener('click', close);

  foot.appendChild(resetBtn);
  foot.appendChild(doneBtn);
  card.appendChild(foot);

  function syncControls(cfg: DiyThemeConfig) {
    card.style.borderColor = cfg.mode === 'default' ? 'rgba(255,255,255,0.18)' : cfg.secondaryHex;

    preview.style.background =
      cfg.backdropStyle === 'grid'
        ? '#050a0f'
        : cfg.backdropStyle === 'obsidian'
        ? '#040406'
        : '#111116';
    preview.style.borderColor = cfg.mode === 'default' ? 'rgba(255,255,255,0.14)' : cfg.secondaryHex;
    prevArt.style.borderRadius = cfg.hudRows ? '8px' : '10px';
    prevArt.style.border = `2px solid ${cfg.hudRows ? cfg.secondaryHex : 'rgba(255,255,255,0.22)'}`;
    prevArt.style.color = cfg.primaryHex;
    prevArt.style.background = cfg.hudRows ? 'rgba(6,17,27,0.9)' : 'rgba(255,255,255,0.06)';
    prevBrand.style.color = cfg.logoStyle === 'cyber' ? cfg.primaryHex : '#ffffff';
    prevStatus.style.color = cfg.mode === 'default' ? 'rgba(255,255,255,0.72)' : cfg.secondaryHex;
    prevStatus.textContent = `${cfg.label} · ${cfg.logoStyle === 'cyber' ? 'Cyber Logo' : 'Classic Logo'}`;

    prevPill.style.background = cfg.primaryHex;
    prevPill.style.color = contrastTextFor(cfg.primaryHex);
    prevPill.style.borderRadius = cfg.hudTabs ? '4px' : '9999px';

    for (const pb of presetBtns) {
      const active = cfg.presetId === pb.id;
      pb.btn.style.borderColor = active ? cfg.primaryHex : 'rgba(255,255,255,0.14)';
      pb.btn.style.background = active ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.04)';
    }

    for (const lb of logoSeg.btns) {
      const active = cfg.logoStyle === lb.id;
      lb.btn.style.borderColor = active ? cfg.secondaryHex : 'rgba(255,255,255,0.14)';
      lb.btn.style.background = active ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.04)';
      lb.btn.style.color = active ? '#ffffff' : '#a1a1aa';
    }

    for (const bb of bgSeg.btns) {
      const active = cfg.backdropStyle === bb.id;
      bb.btn.style.borderColor = active ? cfg.secondaryHex : 'rgba(255,255,255,0.14)';
      bb.btn.style.background = active ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.04)';
      bb.btn.style.color = active ? '#ffffff' : '#a1a1aa';
    }

    for (const tb of toggleBtns) {
      const on = cfg[tb.key];
      tb.btn.style.borderColor = on ? cfg.secondaryHex : 'rgba(255,255,255,0.14)';
      tb.btn.style.background = on ? 'rgba(255,255,255,0.09)' : 'rgba(255,255,255,0.03)';
      tb.stateEl.textContent = on ? 'ON' : 'OFF';
      tb.stateEl.style.background = on ? cfg.primaryHex : 'rgba(255,255,255,0.1)';
      tb.stateEl.style.color = on ? contrastTextFor(cfg.primaryHex) : '#a1a1aa';
    }

    c1Box.inp.value = cfg.primaryHex;
    c1Box.hexTxt.textContent = cfg.primaryHex.toUpperCase();
    c2Box.inp.value = cfg.secondaryHex;
    c2Box.hexTxt.textContent = cfg.secondaryHex.toUpperCase();
    c3Box.inp.value = cfg.tertiaryHex;
    c3Box.hexTxt.textContent = cfg.tertiaryHex.toUpperCase();

    glowSlider.value = String(Math.round(cfg.glowStrength * 100));
    glowSlider.style.accentColor = cfg.primaryHex;
    glowVal.textContent = `${Math.round(cfg.glowStrength * 100)}%`;

    doneBtn.style.background = cfg.primaryHex;
    doneBtn.style.color = contrastTextFor(cfg.primaryHex);

    opts?.onUpdated?.(cfg);
  }

  for (const pb of presetBtns) {
    pb.btn.addEventListener('click', () => {
      syncControls(applyDiyPreset(pb.id));
    });
  }

  syncControls(currentConfig);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  modalEl = overlay;
}
