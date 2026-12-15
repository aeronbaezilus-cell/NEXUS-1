/**
 * Live Clock, Full-Screen Desk Clock & Song Alarm Queue for NEXUS #1
 */

export interface ClockAudioEntry {
  id: string;
  name: string;
  folderPath?: string;
  size: number;
  lastModified: number;
}

export interface ClockTrackMeta {
  id: string;
  title?: string;
  artist?: string;
  album?: string;
  duration?: number;
  coverUrl?: string;
}

export interface NexusClockAlarm {
  id: string;
  time: string; // "HH:MM" 24h
  label: string;
  enabled: boolean;
  days: number[]; // [] = every day (unless once=true), or [0..6]
  once: boolean;
  songIds: string[]; // empty = use Clock Songs list
}

export interface NexusClockPrefs {
  use24h: boolean;
  shuffleSongs: boolean;
}

export interface NexusClockDeps {
  getAudioEntries: () => ClockAudioEntry[];
  getTrackMetaMap: () => Record<string, ClockTrackMeta>;
  getPlaybackInfo?: () => {
    currentTrackId: string | null;
    isPlaying: boolean;
    title: string;
    artist: string;
  };
  playAudioTrack: (id: string, queueIds?: string[]) => void;
  togglePlayPause?: () => void;
  pauseAudio?: () => void;
  prevTrack?: () => void;
  nextTrack?: () => void;
  setWorkspace?: (ws: string) => void;
  showToast: (msg: string) => void;
  onClockStateChange?: () => void;
}

const SONGS_KEY = 'nexus_clock_songs_v1';
const ALARMS_KEY = 'nexus_clock_alarms_v1';
const PREFS_KEY = 'nexus_clock_prefs_v1';
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

let deps: NexusClockDeps | null = null;
let clockSongIds: string[] = loadClockSongs();
let alarms: NexusClockAlarm[] = loadAlarms();
let prefs: NexusClockPrefs = loadPrefs();

let modalOverlayEl: HTMLDivElement | null = null;
let fullClockEl: HTMLDivElement | null = null;
let ringOverlayEl: HTMLDivElement | null = null;
let headerClockHosts = new Set<HTMLElement>();

let showSongPicker = false;
let songPickerTargetAlarmId: string | null = null; // null = global Clock Songs
let songPickerQuery = '';
let showNewAlarmForm = false;
let editingAlarmTime = '07:00';
let editingAlarmLabel = 'Morning Music';
let editingAlarmDays: number[] = [];
let editingAlarmOnce = false;

let tickTimer: number | null = null;
let lastTriggeredMinuteKey = '';
let activeRingingAlarm: {
  label: string;
  timeStr: string;
  songIds: string[];
  hadSongs: boolean;
} | null = null;
let chimeInterval: number | null = null;
let chimeCtx: AudioContext | null = null;
let stylesInjected = false;

function loadClockSongs(): string[] {
  try {
    const raw = localStorage.getItem(SONGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? Array.from(new Set(parsed.map(String))) : [];
  } catch {
    return [];
  }
}

function saveClockSongs(): void {
  try {
    localStorage.setItem(SONGS_KEY, JSON.stringify(clockSongIds));
  } catch {
    // ignore
  }
  updateHeaderClocks();
  deps?.onClockStateChange?.();
}

function loadAlarms(): NexusClockAlarm[] {
  try {
    const raw = localStorage.getItem(ALARMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((a) => a && typeof a === 'object' && typeof a.time === 'string')
      .map((a) => ({
        id: String(a.id || `al_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
        time: /^\d{2}:\d{2}$/.test(a.time) ? a.time : '07:00',
        label: String(a.label || 'Clock Alarm'),
        enabled: !!a.enabled,
        days: Array.isArray(a.days)
          ? a.days.filter((d: any) => Number.isInteger(d) && d >= 0 && d <= 6)
          : [],
        once: !!a.once,
        songIds: Array.isArray(a.songIds) ? a.songIds.map(String) : [],
      }));
  } catch {
    return [];
  }
}

function saveAlarms(): void {
  try {
    localStorage.setItem(ALARMS_KEY, JSON.stringify(alarms));
  } catch {
    // ignore
  }
  updateHeaderClocks();
  deps?.onClockStateChange?.();
}

function loadPrefs(): NexusClockPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { use24h: false, shuffleSongs: false };
    const p = JSON.parse(raw);
    return {
      use24h: !!p?.use24h,
      shuffleSongs: !!p?.shuffleSongs,
    };
  } catch {
    return { use24h: false, shuffleSongs: false };
  }
}

function savePrefs(): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
  updateHeaderClocks();
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatClockParts(d: Date, use24h: boolean): {
  hm: string;
  sec: string;
  ampm: string;
  dateStr: string;
} {
  const h24 = d.getHours();
  const min = pad2(d.getMinutes());
  const sec = pad2(d.getSeconds());
  let hm = `${pad2(h24)}:${min}`;
  let ampm = '';
  if (!use24h) {
    ampm = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 || 12;
    hm = `${h12}:${min}`;
  }
  let dateStr = '';
  try {
    dateStr = d.toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    dateStr = d.toDateString();
  }
  return { hm, sec, ampm, dateStr };
}

function formatAlarmDisplay(hhmm: string, use24h: boolean): { main: string; ampm: string } {
  const [hStr, mStr] = hhmm.split(':');
  const h24 = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h24) || !Number.isFinite(m)) return { main: hhmm, ampm: '' };
  if (use24h) return { main: `${pad2(h24)}:${pad2(m)}`, ampm: '' };
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 || 12;
  return { main: `${h12}:${pad2(m)}`, ampm };
}

function formatDur(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${m}:${pad2(s)}`;
}

function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

function resolveValidSongs(ids: string[]): ClockAudioEntry[] {
  const entries = deps?.getAudioEntries() || [];
  if (entries.length === 0) return [];
  const map = new Map<string, ClockAudioEntry>();
  for (const e of entries) map.set(e.id, e);
  const out: ClockAudioEntry[] = [];
  for (const id of ids) {
    const found = map.get(id);
    if (found) out.push(found);
  }
  return out;
}

export function getClockSongsCount(): number {
  const valid = resolveValidSongs(clockSongIds);
  return valid.length > 0 ? valid.length : clockSongIds.length;
}

export function getArmedAlarmsCount(): number {
  return alarms.filter((a) => a.enabled).length;
}

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function playSongsQueue(ids: string[], shuffle = prefs.shuffleSongs): boolean {
  if (!deps) return false;
  let valid = resolveValidSongs(ids);
  if (valid.length === 0) {
    valid = resolveValidSongs(clockSongIds);
  }
  if (valid.length === 0) return false;
  const ordered = shuffle ? shuffleArray(valid) : valid;
  const qIds = ordered.map((x) => x.id);
  deps.playAudioTrack(qIds[0], qIds);
  return true;
}

export function addSongsToClock(ids: string[], openModalAfter = false): number {
  const clean = ids.filter(Boolean);
  if (clean.length === 0) return 0;
  let added = 0;
  const set = new Set(clockSongIds);
  for (const id of clean) {
    if (!set.has(id)) {
      set.add(id);
      clockSongIds.push(id);
      added++;
    }
  }
  saveClockSongs();
  if (added > 0) {
    deps?.showToast(
      added === 1 ? 'Added song to Clock' : `Added ${added} songs to Clock`
    );
  } else {
    deps?.showToast('Song already in Clock');
  }
  if (modalOverlayEl) renderClockModal();
  if (openModalAfter && !modalOverlayEl) openClockModal();
  return added;
}

export function toggleSongInClock(id: string): boolean {
  const idx = clockSongIds.indexOf(id);
  if (idx >= 0) {
    clockSongIds.splice(idx, 1);
    saveClockSongs();
    if (modalOverlayEl) renderClockModal();
    return false;
  }
  clockSongIds.push(id);
  saveClockSongs();
  if (modalOverlayEl) renderClockModal();
  return true;
}

function stopChime(): void {
  if (chimeInterval !== null) {
    window.clearInterval(chimeInterval);
    chimeInterval = null;
  }
  if (chimeCtx) {
    try {
      void chimeCtx.close();
    } catch {
      // ignore
    }
    chimeCtx = null;
  }
}

function startFallbackChime(): void {
  stopChime();
  const playPulse = () => {
    try {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctx) return;
      if (!chimeCtx || chimeCtx.state === 'closed') {
        chimeCtx = new Ctx();
      }
      if (chimeCtx.state === 'suspended') {
        void chimeCtx.resume();
      }
      const now = chimeCtx.currentTime;
      const freqs = [523.25, 659.25, 783.99];
      freqs.forEach((f, idx) => {
        if (!chimeCtx) return;
        const osc = chimeCtx.createOscillator();
        const gain = chimeCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, now + idx * 0.12);
        gain.gain.setValueAtTime(0.001, now + idx * 0.12);
        gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.12 + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + 0.48);
        osc.connect(gain);
        gain.connect(chimeCtx.destination);
        osc.start(now + idx * 0.12);
        osc.stop(now + idx * 0.12 + 0.5);
      });
    } catch {
      // ignore audio context errors
    }
  };
  playPulse();
  chimeInterval = window.setInterval(playPulse, 2200);
}

function triggerAlarm(alarm: { label: string; time: string; songIds: string[] }): void {
  const targetSongs =
    alarm.songIds.length > 0 ? alarm.songIds : [...clockSongIds];
  let startedSongs = playSongsQueue(targetSongs);
  if (!startedSongs) {
    const all = deps?.getAudioEntries() || [];
    if (all.length > 0) {
      deps?.playAudioTrack(
        all[0].id,
        all.map((a) => a.id)
      );
      startedSongs = true;
    }
  }
  if (!startedSongs) {
    startFallbackChime();
  }
  const disp = formatAlarmDisplay(alarm.time, prefs.use24h);
  activeRingingAlarm = {
    label: alarm.label || 'Clock Alarm',
    timeStr: `${disp.main}${disp.ampm ? ` ${disp.ampm}` : ''}`,
    songIds: targetSongs,
    hadSongs: startedSongs,
  };
  renderRingOverlay();
}

function dismissRingingAlarm(stopPlayback: boolean): void {
  stopChime();
  if (stopPlayback) {
    deps?.pauseAudio?.();
  }
  activeRingingAlarm = null;
  if (ringOverlayEl) {
    ringOverlayEl.remove();
    ringOverlayEl = null;
  }
}

function snoozeRingingAlarm(minutes = 5): void {
  const cur = activeRingingAlarm;
  dismissRingingAlarm(true);
  if (!cur) return;
  const target = new Date(Date.now() + minutes * 60_000);
  const hhmm = `${pad2(target.getHours())}:${pad2(target.getMinutes())}`;
  alarms.unshift({
    id: `al_snooze_${Date.now()}`,
    time: hhmm,
    label: `${cur.label} (Snooze)`,
    enabled: true,
    days: [],
    once: true,
    songIds: [...cur.songIds],
  });
  saveAlarms();
  deps?.showToast(`Snoozed ${minutes} minutes (${formatAlarmDisplay(hhmm, prefs.use24h).main})`);
  if (modalOverlayEl) renderClockModal();
}

function renderRingOverlay(): void {
  ensureClockStyles();
  if (!activeRingingAlarm) return;
  if (!ringOverlayEl) {
    ringOverlayEl = document.createElement('div');
    ringOverlayEl.className = 'nx-clk-ring-overlay';
    ringOverlayEl.setAttribute('data-nexus-modal', 'true');
    document.body.appendChild(ringOverlayEl);
  }
  const pb = deps?.getPlaybackInfo?.();
  const trackLine = activeRingingAlarm.hadSongs
    ? pb?.title || 'Playing Clock Songs'
    : 'Built-in Alarm Chime';

  ringOverlayEl.innerHTML = '';
  const card = document.createElement('div');
  card.className = 'nx-clk-ring-card';

  const badge = document.createElement('div');
  badge.className = 'nx-clk-ring-badge';
  badge.textContent = activeRingingAlarm.label;
  card.appendChild(badge);

  const timeEl = document.createElement('div');
  timeEl.className = 'nx-clk-ring-time';
  timeEl.textContent = activeRingingAlarm.timeStr;
  card.appendChild(timeEl);

  const songEl = document.createElement('div');
  songEl.className = 'nx-clk-ring-song';
  songEl.textContent = trackLine;
  card.appendChild(songEl);

  const btns = document.createElement('div');
  btns.className = 'nx-clk-ring-actions';

  const snoozeBtn = document.createElement('button');
  snoozeBtn.type = 'button';
  snoozeBtn.className = 'nx-clk-btn';
  snoozeBtn.textContent = 'Snooze 5 min';
  snoozeBtn.onclick = () => snoozeRingingAlarm(5);

  const keepBtn = document.createElement('button');
  keepBtn.type = 'button';
  keepBtn.className = 'nx-clk-btn';
  keepBtn.textContent = activeRingingAlarm.hadSongs ? 'Keep Playing' : 'Dismiss';
  keepBtn.onclick = () => dismissRingingAlarm(false);

  btns.appendChild(snoozeBtn);
  btns.appendChild(keepBtn);

  if (activeRingingAlarm.hadSongs) {
    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'nx-clk-btn nx-clk-btn-primary';
    stopBtn.textContent = 'Stop & Dismiss';
    stopBtn.onclick = () => dismissRingingAlarm(true);
    btns.appendChild(stopBtn);
  }

  card.appendChild(btns);
  ringOverlayEl.appendChild(card);
}

function updateHeaderClocks(): void {
  const now = new Date();
  const { hm, ampm } = formatClockParts(now, prefs.use24h);
  const armed = getArmedAlarmsCount() > 0;
  const label = ampm ? `${hm} ${ampm}` : hm;

  for (const host of Array.from(headerClockHosts)) {
    if (!host.isConnected) {
      headerClockHosts.delete(host);
      continue;
    }
    const timeSpan = host.querySelector('[data-nx-clock-text]') as HTMLElement | null;
    const dot = host.querySelector('[data-nx-clock-dot]') as HTMLElement | null;
    if (timeSpan && timeSpan.textContent !== label) {
      timeSpan.textContent = label;
    }
    if (dot) {
      dot.style.display = armed ? 'inline-block' : 'none';
    }
  }
}

function updateLiveClockFaces(): void {
  const now = new Date();
  const parts = formatClockParts(now, prefs.use24h);
  if (modalOverlayEl) {
    const tEl = modalOverlayEl.querySelector('[data-nx-modal-time]');
    const sEl = modalOverlayEl.querySelector('[data-nx-modal-sec]');
    const aEl = modalOverlayEl.querySelector('[data-nx-modal-ampm]');
    const dEl = modalOverlayEl.querySelector('[data-nx-modal-date]');
    if (tEl) tEl.textContent = parts.hm;
    if (sEl) sEl.textContent = `:${parts.sec}`;
    if (aEl) aEl.textContent = parts.ampm;
    if (dEl) dEl.textContent = parts.dateStr;
  }
  if (fullClockEl) {
    const tEl = fullClockEl.querySelector('[data-nx-full-time]');
    const sEl = fullClockEl.querySelector('[data-nx-full-sec]');
    const aEl = fullClockEl.querySelector('[data-nx-full-ampm]');
    const dEl = fullClockEl.querySelector('[data-nx-full-date]');
    const nEl = fullClockEl.querySelector('[data-nx-full-nowplaying]');
    const pBtn = fullClockEl.querySelector('[data-nx-full-playbtn]');
    if (tEl) tEl.textContent = parts.hm;
    if (sEl) sEl.textContent = `:${parts.sec}`;
    if (aEl) aEl.textContent = parts.ampm;
    if (dEl) dEl.textContent = parts.dateStr;
    const pb = deps?.getPlaybackInfo?.();
    if (nEl) {
      if (pb?.currentTrackId && pb.title) {
        nEl.textContent = `${pb.isPlaying ? 'Playing' : 'Paused'} · ${pb.title}${
          pb.artist && pb.artist !== '<unknown>' ? ` — ${pb.artist}` : ''
        }`;
      } else {
        const cnt = getClockSongsCount();
        nEl.textContent =
          cnt > 0
            ? `${cnt} song${cnt === 1 ? '' : 's'} ready in Clock`
            : 'No song playing · Add songs to Clock';
      }
    }
    if (pBtn) {
      pBtn.textContent = pb?.isPlaying ? 'Pause' : 'Play';
    }
  }
}

function tickClockEngine(): void {
  const now = new Date();
  updateHeaderClocks();
  updateLiveClockFaces();

  const curHHMM = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  const minuteKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${curHHMM}`;
  if (minuteKey === lastTriggeredMinuteKey) return;

  const day = now.getDay();
  const due = alarms.filter((a) => {
    if (!a.enabled || a.time !== curHHMM) return false;
    if (a.days.length === 0) return true;
    return a.days.includes(day);
  });
  if (due.length === 0) return;

  lastTriggeredMinuteKey = minuteKey;
  let disabledOnce = false;
  for (const a of due) {
    if (a.once) {
      a.enabled = false;
      disabledOnce = true;
    }
  }
  if (disabledOnce) {
    saveAlarms();
    if (modalOverlayEl) renderClockModal();
  }
  triggerAlarm(due[0]);
}

function ensureClockLoop(): void {
  if (tickTimer !== null) return;
  tickTimer = window.setInterval(tickClockEngine, 1000);
}

export function mountHeaderClock(el: HTMLElement | null): void {
  if (!el) return;
  headerClockHosts.add(el);
  if (el.dataset.nxClockMounted !== '1') {
    el.dataset.nxClockMounted = '1';
    el.innerHTML = '';
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.style.flexShrink = '0';
    const c = document.createElementNS(svgNS, 'circle');
    c.setAttribute('cx', '12');
    c.setAttribute('cy', '12');
    c.setAttribute('r', '10');
    const p = document.createElementNS(svgNS, 'polyline');
    p.setAttribute('points', '12 6 12 12 16 14');
    svg.appendChild(c);
    svg.appendChild(p);
    el.appendChild(svg);

    const span = document.createElement('span');
    span.setAttribute('data-nx-clock-text', '1');
    span.style.fontVariantNumeric = 'tabular-nums';
    span.style.whiteSpace = 'nowrap';
    el.appendChild(span);

    const dot = document.createElement('span');
    dot.setAttribute('data-nx-clock-dot', '1');
    dot.style.width = '6px';
    dot.style.height = '6px';
    dot.style.borderRadius = '9999px';
    dot.style.background = '#fbbf24';
    dot.style.display = 'none';
    dot.style.flexShrink = '0';
    el.appendChild(dot);
  }
  updateHeaderClocks();
}

export function closeFullClockScreen(): void {
  if (fullClockEl) {
    fullClockEl.remove();
    fullClockEl = null;
  }
}

export function openFullClockScreen(): void {
  ensureClockStyles();
  if (fullClockEl) {
    updateLiveClockFaces();
    return;
  }
  fullClockEl = document.createElement('div');
  fullClockEl.className = 'nx-clk-full';
  fullClockEl.setAttribute('data-nexus-modal', 'true');

  const topBar = document.createElement('div');
  topBar.className = 'nx-clk-full-top';

  const fmtBtn = document.createElement('button');
  fmtBtn.type = 'button';
  fmtBtn.className = 'nx-clk-chip';
  fmtBtn.textContent = prefs.use24h ? '24H' : '12H';
  fmtBtn.onclick = () => {
    prefs.use24h = !prefs.use24h;
    savePrefs();
    fmtBtn.textContent = prefs.use24h ? '24H' : '12H';
    updateLiveClockFaces();
  };

  const exitBtn = document.createElement('button');
  exitBtn.type = 'button';
  exitBtn.className = 'nx-clk-chip';
  exitBtn.textContent = 'Exit Clock';
  exitBtn.onclick = closeFullClockScreen;

  topBar.appendChild(fmtBtn);
  topBar.appendChild(exitBtn);
  fullClockEl.appendChild(topBar);

  const center = document.createElement('div');
  center.className = 'nx-clk-full-center';

  const timeRow = document.createElement('div');
  timeRow.className = 'nx-clk-full-time-row';
  const tSpan = document.createElement('span');
  tSpan.className = 'nx-clk-full-time';
  tSpan.setAttribute('data-nx-full-time', '1');
  const sideCol = document.createElement('div');
  sideCol.className = 'nx-clk-full-side';
  const sSpan = document.createElement('span');
  sSpan.className = 'nx-clk-full-sec';
  sSpan.setAttribute('data-nx-full-sec', '1');
  const aSpan = document.createElement('span');
  aSpan.className = 'nx-clk-full-ampm';
  aSpan.setAttribute('data-nx-full-ampm', '1');
  sideCol.appendChild(aSpan);
  sideCol.appendChild(sSpan);
  timeRow.appendChild(tSpan);
  timeRow.appendChild(sideCol);
  center.appendChild(timeRow);

  const dateEl = document.createElement('div');
  dateEl.className = 'nx-clk-full-date';
  dateEl.setAttribute('data-nx-full-date', '1');
  center.appendChild(dateEl);

  const armed = alarms.filter((a) => a.enabled);
  if (armed.length > 0) {
    const alarmPill = document.createElement('div');
    alarmPill.className = 'nx-clk-full-alarm';
    const nextDisp = formatAlarmDisplay(armed[0].time, prefs.use24h);
    alarmPill.textContent = `Alarm set · ${nextDisp.main}${
      nextDisp.ampm ? ` ${nextDisp.ampm}` : ''
    }${armed.length > 1 ? ` (+${armed.length - 1} more)` : ''}`;
    center.appendChild(alarmPill);
  }

  const npEl = document.createElement('div');
  npEl.className = 'nx-clk-full-np';
  npEl.setAttribute('data-nx-full-nowplaying', '1');
  center.appendChild(npEl);

  const ctrlRow = document.createElement('div');
  ctrlRow.className = 'nx-clk-full-ctrls';

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'nx-clk-btn';
  prevBtn.textContent = 'Prev';
  prevBtn.onclick = () => deps?.prevTrack?.();

  const playBtn = document.createElement('button');
  playBtn.type = 'button';
  playBtn.className = 'nx-clk-btn nx-clk-btn-primary';
  playBtn.setAttribute('data-nx-full-playbtn', '1');
  playBtn.textContent = 'Play';
  playBtn.onclick = () => {
    const pb = deps?.getPlaybackInfo?.();
    if (!pb?.currentTrackId && clockSongIds.length > 0) {
      playSongsQueue(clockSongIds);
    } else {
      deps?.togglePlayPause?.();
    }
    setTimeout(updateLiveClockFaces, 60);
  };

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'nx-clk-btn';
  nextBtn.textContent = 'Next';
  nextBtn.onclick = () => deps?.nextTrack?.();

  ctrlRow.appendChild(prevBtn);
  ctrlRow.appendChild(playBtn);
  ctrlRow.appendChild(nextBtn);

  if (clockSongIds.length > 0) {
    const clkPlayBtn = document.createElement('button');
    clkPlayBtn.type = 'button';
    clkPlayBtn.className = 'nx-clk-btn';
    clkPlayBtn.textContent = 'Play Clock Songs';
    clkPlayBtn.onclick = () => {
      playSongsQueue(clockSongIds);
      setTimeout(updateLiveClockFaces, 60);
    };
    ctrlRow.appendChild(clkPlayBtn);
  }

  center.appendChild(ctrlRow);
  fullClockEl.appendChild(center);
  document.body.appendChild(fullClockEl);
  updateLiveClockFaces();
}

export function closeClockModal(): void {
  showSongPicker = false;
  songPickerTargetAlarmId = null;
  songPickerQuery = '';
  if (modalOverlayEl) {
    modalOverlayEl.remove();
    modalOverlayEl = null;
  }
}

export function openClockModal(): void {
  ensureClockStyles();
  if (!modalOverlayEl) {
    modalOverlayEl = document.createElement('div');
    modalOverlayEl.className = 'nh-overlay nx-clk-overlay';
    modalOverlayEl.setAttribute('data-nexus-modal', 'true');
    modalOverlayEl.setAttribute('role', 'dialog');
    modalOverlayEl.setAttribute('aria-modal', 'true');
    modalOverlayEl.setAttribute('aria-label', 'Clock and Music Alarms');
    modalOverlayEl.addEventListener('click', (e) => {
      if (e.target === modalOverlayEl) closeClockModal();
    });
    document.body.appendChild(modalOverlayEl);
  }
  renderClockModal();
}

function getTargetSongSet(): Set<string> {
  if (songPickerTargetAlarmId) {
    const al = alarms.find((a) => a.id === songPickerTargetAlarmId);
    return new Set(al?.songIds || []);
  }
  return new Set(clockSongIds);
}

function toggleTargetSong(id: string): void {
  if (songPickerTargetAlarmId) {
    const al = alarms.find((a) => a.id === songPickerTargetAlarmId);
    if (!al) return;
    const idx = al.songIds.indexOf(id);
    if (idx >= 0) al.songIds.splice(idx, 1);
    else al.songIds.push(id);
    saveAlarms();
  } else {
    toggleSongInClock(id);
    return;
  }
  renderClockModal();
}

function renderClockModal(): void {
  if (!modalOverlayEl) return;
  modalOverlayEl.innerHTML = '';

  const sheet = document.createElement('div');
  sheet.className = 'nx-clk-sheet';

  // Top Header
  const top = document.createElement('div');
  top.className = 'nx-clk-header';

  const titleWrap = document.createElement('div');
  titleWrap.style.display = 'flex';
  titleWrap.style.alignItems = 'center';
  titleWrap.style.gap = '10px';
  const titleEl = document.createElement('h2');
  titleEl.className = 'nx-clk-title';
  titleEl.textContent = showSongPicker
    ? songPickerTargetAlarmId
      ? 'Select Alarm Songs'
      : 'Add Songs to Clock'
    : 'Clock & Music Alarms';
  titleWrap.appendChild(titleEl);
  top.appendChild(titleWrap);

  const rightBtns = document.createElement('div');
  rightBtns.style.display = 'flex';
  rightBtns.style.gap = '8px';
  if (showSongPicker) {
    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'nx-clk-btn nx-clk-btn-primary';
    doneBtn.textContent = 'Done';
    doneBtn.onclick = () => {
      showSongPicker = false;
      songPickerTargetAlarmId = null;
      songPickerQuery = '';
      renderClockModal();
    };
    rightBtns.appendChild(doneBtn);
  } else {
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'nx-clk-icon-btn';
    closeBtn.setAttribute('aria-label', 'Close clock');
    closeBtn.textContent = '✕';
    closeBtn.onclick = closeClockModal;
    rightBtns.appendChild(closeBtn);
  }
  top.appendChild(rightBtns);
  sheet.appendChild(top);

  const body = document.createElement('div');
  body.className = 'nx-clk-body';

  const allAudio = deps?.getAudioEntries() || [];
  const metaMap = deps?.getTrackMetaMap() || {};

  // Song Picker View
  if (showSongPicker) {
    const searchRow = document.createElement('div');
    searchRow.className = 'nx-clk-picker-bar';
    const searchInput = document.createElement('input');
    searchInput.type = 'text';
    searchInput.className = 'nx-clk-input';
    searchInput.placeholder = 'Search songs by title, artist, or filename...';
    searchInput.value = songPickerQuery;
    searchInput.oninput = () => {
      songPickerQuery = searchInput.value;
      renderPickerRows();
    };
    searchRow.appendChild(searchInput);

    const bulkRow = document.createElement('div');
    bulkRow.style.display = 'flex';
    bulkRow.style.gap = '6px';

    const addAllBtn = document.createElement('button');
    addAllBtn.type = 'button';
    addAllBtn.className = 'nx-clk-chip';
    addAllBtn.textContent = 'Add All';
    addAllBtn.onclick = () => {
      const q = songPickerQuery.trim().toLowerCase();
      const matched = allAudio.filter((a) => {
        if (!q) return true;
        const m = metaMap[a.id];
        return (
          a.name.toLowerCase().includes(q) ||
          (m?.title || '').toLowerCase().includes(q) ||
          (m?.artist || '').toLowerCase().includes(q)
        );
      });
      if (songPickerTargetAlarmId) {
        const al = alarms.find((x) => x.id === songPickerTargetAlarmId);
        if (al) {
          const set = new Set(al.songIds);
          for (const item of matched) {
            if (!set.has(item.id)) {
              set.add(item.id);
              al.songIds.push(item.id);
            }
          }
          saveAlarms();
          renderClockModal();
        }
      } else {
        addSongsToClock(matched.map((x) => x.id));
      }
    };

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'nx-clk-chip';
    clearBtn.textContent = 'Clear';
    clearBtn.onclick = () => {
      if (songPickerTargetAlarmId) {
        const al = alarms.find((x) => x.id === songPickerTargetAlarmId);
        if (al) {
          al.songIds = [];
          saveAlarms();
          renderClockModal();
        }
      } else {
        clockSongIds = [];
        saveClockSongs();
        renderClockModal();
      }
    };
    bulkRow.appendChild(addAllBtn);
    bulkRow.appendChild(clearBtn);
    searchRow.appendChild(bulkRow);
    body.appendChild(searchRow);

    const listBox = document.createElement('div');
    listBox.className = 'nx-clk-list';
    body.appendChild(listBox);

    const renderPickerRows = () => {
      listBox.innerHTML = '';
      const q = songPickerQuery.trim().toLowerCase();
      const selected = getTargetSongSet();
      const filtered = allAudio.filter((a) => {
        if (!q) return true;
        const m = metaMap[a.id];
        return (
          a.name.toLowerCase().includes(q) ||
          (m?.title || '').toLowerCase().includes(q) ||
          (m?.artist || '').toLowerCase().includes(q)
        );
      });
      if (filtered.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'nx-clk-empty';
        empty.textContent =
          allAudio.length === 0
            ? 'No songs found in your library yet.'
            : 'No songs match your search.';
        listBox.appendChild(empty);
        return;
      }
      for (const entry of filtered.slice(0, 250)) {
        const m = metaMap[entry.id];
        const isSel = selected.has(entry.id);
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `nx-clk-song-row ${isSel ? 'is-selected' : ''}`;
        row.onclick = () => toggleTargetSong(entry.id);

        const check = document.createElement('span');
        check.className = `nx-clk-check ${isSel ? 'is-checked' : ''}`;
        check.textContent = isSel ? '✓' : '+';
        row.appendChild(check);

        const info = document.createElement('div');
        info.className = 'nx-clk-song-info';
        const t = document.createElement('div');
        t.className = 'nx-clk-song-title';
        t.textContent = m?.title || stripExt(entry.name);
        const sub = document.createElement('div');
        sub.className = 'nx-clk-song-sub';
        sub.textContent = [
          m?.artist && m.artist !== '<unknown>' ? m.artist : '',
          m?.duration ? formatDur(m.duration) : '',
        ]
          .filter(Boolean)
          .join(' · ') || entry.name;
        info.appendChild(t);
        info.appendChild(sub);
        row.appendChild(info);

        listBox.appendChild(row);
      }
    };

    renderPickerRows();
    sheet.appendChild(body);
    modalOverlayEl.appendChild(sheet);
    return;
  }

  // 1. Live Clock Hero
  const hero = document.createElement('div');
  hero.className = 'nx-clk-hero';

  const heroLeft = document.createElement('div');
  const timeWrap = document.createElement('div');
  timeWrap.className = 'nx-clk-hero-time-row';
  const modalTime = document.createElement('span');
  modalTime.className = 'nx-clk-hero-time';
  modalTime.setAttribute('data-nx-modal-time', '1');
  const modalSec = document.createElement('span');
  modalSec.className = 'nx-clk-hero-sec';
  modalSec.setAttribute('data-nx-modal-sec', '1');
  const modalAmPm = document.createElement('span');
  modalAmPm.className = 'nx-clk-hero-ampm';
  modalAmPm.setAttribute('data-nx-modal-ampm', '1');
  timeWrap.appendChild(modalTime);
  timeWrap.appendChild(modalSec);
  timeWrap.appendChild(modalAmPm);

  const modalDate = document.createElement('div');
  modalDate.className = 'nx-clk-hero-date';
  modalDate.setAttribute('data-nx-modal-date', '1');
  heroLeft.appendChild(timeWrap);
  heroLeft.appendChild(modalDate);

  const heroBtns = document.createElement('div');
  heroBtns.className = 'nx-clk-hero-actions';

  const fmtToggle = document.createElement('button');
  fmtToggle.type = 'button';
  fmtToggle.className = 'nx-clk-chip';
  fmtToggle.textContent = prefs.use24h ? '24-Hour' : '12-Hour';
  fmtToggle.onclick = () => {
    prefs.use24h = !prefs.use24h;
    savePrefs();
    renderClockModal();
  };

  const fullBtn = document.createElement('button');
  fullBtn.type = 'button';
  fullBtn.className = 'nx-clk-chip';
  fullBtn.textContent = 'Full Screen Clock';
  fullBtn.onclick = () => {
    closeClockModal();
    openFullClockScreen();
  };

  heroBtns.appendChild(fmtToggle);
  heroBtns.appendChild(fullBtn);
  hero.appendChild(heroLeft);
  hero.appendChild(heroBtns);
  body.appendChild(hero);

  // 2. Clock Songs Section
  const validClockSongs = resolveValidSongs(clockSongIds);
  const songsCard = document.createElement('div');
  songsCard.className = 'nx-clk-card';

  const songsTop = document.createElement('div');
  songsTop.className = 'nx-clk-card-head';
  const songsHeading = document.createElement('div');
  songsHeading.innerHTML = `<div class="nx-clk-card-title">Clock Songs (${validClockSongs.length})</div><div class="nx-clk-card-sub">Songs added to the Clock for playback & alarms</div>`;
  songsTop.appendChild(songsHeading);

  const songsActions = document.createElement('div');
  songsActions.style.display = 'flex';
  songsActions.style.flexWrap = 'wrap';
  songsActions.style.gap = '6px';

  const addSongsBtn = document.createElement('button');
  addSongsBtn.type = 'button';
  addSongsBtn.className = 'nx-clk-btn nx-clk-btn-primary';
  addSongsBtn.textContent = '+ Add Songs';
  addSongsBtn.onclick = () => {
    songPickerTargetAlarmId = null;
    songPickerQuery = '';
    showSongPicker = true;
    renderClockModal();
  };
  songsActions.appendChild(addSongsBtn);

  if (validClockSongs.length > 0) {
    const shufBtn = document.createElement('button');
    shufBtn.type = 'button';
    shufBtn.className = `nx-clk-chip ${prefs.shuffleSongs ? 'is-active' : ''}`;
    shufBtn.textContent = prefs.shuffleSongs ? 'Shuffle: On' : 'Shuffle: Off';
    shufBtn.onclick = () => {
      prefs.shuffleSongs = !prefs.shuffleSongs;
      savePrefs();
      renderClockModal();
    };

    const playClkBtn = document.createElement('button');
    playClkBtn.type = 'button';
    playClkBtn.className = 'nx-clk-chip';
    playClkBtn.textContent = 'Play All';
    playClkBtn.onclick = () => {
      if (playSongsQueue(clockSongIds)) {
        deps?.setWorkspace?.('audio');
        closeClockModal();
      }
    };
    songsActions.appendChild(shufBtn);
    songsActions.appendChild(playClkBtn);
  }

  songsTop.appendChild(songsActions);
  songsCard.appendChild(songsTop);

  if (validClockSongs.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'nx-clk-empty';
    empty.textContent = 'No songs added to the Clock yet. Tap "+ Add Songs" to pick tracks.';
    songsCard.appendChild(empty);
  } else {
    const sList = document.createElement('div');
    sList.className = 'nx-clk-song-list';
    for (let idx = 0; idx < validClockSongs.length; idx++) {
      const entry = validClockSongs[idx];
      const m = metaMap[entry.id];
      const row = document.createElement('div');
      row.className = 'nx-clk-added-row';

      const playMain = document.createElement('button');
      playMain.type = 'button';
      playMain.className = 'nx-clk-added-main';
      playMain.onclick = () => {
        const rest = validClockSongs.slice(idx).concat(validClockSongs.slice(0, idx));
        deps?.playAudioTrack(
          entry.id,
          rest.map((x) => x.id)
        );
        deps?.setWorkspace?.('audio');
        closeClockModal();
      };
      const tDiv = document.createElement('div');
      tDiv.className = 'nx-clk-song-title';
      tDiv.textContent = m?.title || stripExt(entry.name);
      const sDiv = document.createElement('div');
      sDiv.className = 'nx-clk-song-sub';
      sDiv.textContent = [
        m?.artist && m.artist !== '<unknown>' ? m.artist : '',
        m?.duration ? formatDur(m.duration) : '',
      ]
        .filter(Boolean)
        .join(' · ') || entry.name;
      playMain.appendChild(tDiv);
      playMain.appendChild(sDiv);
      row.appendChild(playMain);

      const remBtn = document.createElement('button');
      remBtn.type = 'button';
      remBtn.className = 'nx-clk-icon-btn-sm';
      remBtn.setAttribute('aria-label', 'Remove song from clock');
      remBtn.textContent = '✕';
      remBtn.onclick = () => toggleSongInClock(entry.id);
      row.appendChild(remBtn);

      sList.appendChild(row);
    }
    songsCard.appendChild(sList);
  }
  body.appendChild(songsCard);

  // 3. Alarms Section
  const alarmsCard = document.createElement('div');
  alarmsCard.className = 'nx-clk-card';

  const alarmsTop = document.createElement('div');
  alarmsTop.className = 'nx-clk-card-head';
  alarmsTop.innerHTML = `<div class="nx-clk-card-title">Clock Alarms (${alarms.length})</div><div class="nx-clk-card-sub">Play your Clock songs automatically at a set time</div>`;

  const addAlarmToggle = document.createElement('button');
  addAlarmToggle.type = 'button';
  addAlarmToggle.className = 'nx-clk-btn';
  addAlarmToggle.textContent = showNewAlarmForm ? 'Cancel' : '+ New Alarm';
  addAlarmToggle.onclick = () => {
    showNewAlarmForm = !showNewAlarmForm;
    renderClockModal();
  };
  alarmsTop.appendChild(addAlarmToggle);
  alarmsCard.appendChild(alarmsTop);

  if (showNewAlarmForm) {
    const form = document.createElement('form');
    form.className = 'nx-clk-alarm-form';
    form.onsubmit = (e) => {
      e.preventDefault();
      const newAl: NexusClockAlarm = {
        id: `al_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        time: /^\d{2}:\d{2}$/.test(editingAlarmTime) ? editingAlarmTime : '07:00',
        label: editingAlarmLabel.trim() || 'Music Alarm',
        enabled: true,
        days: editingAlarmOnce ? [] : [...editingAlarmDays],
        once: editingAlarmOnce,
        songIds: [],
      };
      alarms.unshift(newAl);
      saveAlarms();
      showNewAlarmForm = false;
      deps?.showToast(`Alarm set for ${formatAlarmDisplay(newAl.time, prefs.use24h).main}`);
      renderClockModal();
    };

    const row1 = document.createElement('div');
    row1.className = 'nx-clk-form-grid';

    const timeInp = document.createElement('input');
    timeInp.type = 'time';
    timeInp.className = 'nx-clk-input nx-clk-time-input';
    timeInp.value = editingAlarmTime;
    timeInp.oninput = () => {
      editingAlarmTime = timeInp.value;
    };

    const lblInp = document.createElement('input');
    lblInp.type = 'text';
    lblInp.className = 'nx-clk-input';
    lblInp.placeholder = 'Alarm label (e.g. Morning)';
    lblInp.value = editingAlarmLabel;
    lblInp.oninput = () => {
      editingAlarmLabel = lblInp.value;
    };

    row1.appendChild(timeInp);
    row1.appendChild(lblInp);
    form.appendChild(row1);

    const daysRow = document.createElement('div');
    daysRow.className = 'nx-clk-days-row';

    const onceBtn = document.createElement('button');
    onceBtn.type = 'button';
    onceBtn.className = `nx-clk-day-btn ${editingAlarmOnce ? 'is-on' : ''}`;
    onceBtn.textContent = 'Once';
    onceBtn.onclick = () => {
      editingAlarmOnce = !editingAlarmOnce;
      if (editingAlarmOnce) editingAlarmDays = [];
      renderClockModal();
    };
    daysRow.appendChild(onceBtn);

    DAY_LABELS.forEach((dLbl, dIdx) => {
      const b = document.createElement('button');
      b.type = 'button';
      const active = !editingAlarmOnce && editingAlarmDays.includes(dIdx);
      b.className = `nx-clk-day-btn ${active ? 'is-on' : ''}`;
      b.textContent = dLbl;
      b.onclick = () => {
        editingAlarmOnce = false;
        const idx = editingAlarmDays.indexOf(dIdx);
        if (idx >= 0) editingAlarmDays.splice(idx, 1);
        else editingAlarmDays.push(dIdx);
        renderClockModal();
      };
      daysRow.appendChild(b);
    });
    form.appendChild(daysRow);

    const saveAlBtn = document.createElement('button');
    saveAlBtn.type = 'submit';
    saveAlBtn.className = 'nx-clk-btn nx-clk-btn-primary';
    saveAlBtn.style.width = '100%';
    saveAlBtn.textContent = 'Save Alarm';
    form.appendChild(saveAlBtn);

    alarmsCard.appendChild(form);
  }

  if (alarms.length === 0 && !showNewAlarmForm) {
    const empty = document.createElement('p');
    empty.className = 'nx-clk-empty';
    empty.textContent = 'No alarms set. Tap "+ New Alarm" to wake or play songs on schedule.';
    alarmsCard.appendChild(empty);
  } else {
    for (const al of alarms) {
      const item = document.createElement('div');
      item.className = `nx-clk-alarm-item ${al.enabled ? '' : 'is-off'}`;

      const left = document.createElement('div');
      left.style.minWidth = '0';
      left.style.flex = '1';

      const disp = formatAlarmDisplay(al.time, prefs.use24h);
      const tLine = document.createElement('div');
      tLine.className = 'nx-clk-alarm-time';
      tLine.textContent = `${disp.main}${disp.ampm ? ` ${disp.ampm}` : ''}`;

      const metaLine = document.createElement('div');
      metaLine.className = 'nx-clk-alarm-meta';
      const repeatText = al.once
        ? 'Once'
        : al.days.length === 0 || al.days.length === 7
          ? 'Every day'
          : al.days
              .slice()
              .sort()
              .map((d) => DAY_LABELS[d])
              .join(', ');
      const customSongs = resolveValidSongs(al.songIds);
      const songText =
        customSongs.length > 0
          ? `${customSongs.length} custom song${customSongs.length === 1 ? '' : 's'}`
          : `Clock Songs (${validClockSongs.length})`;
      metaLine.textContent = `${al.label} · ${repeatText} · ${songText}`;

      left.appendChild(tLine);
      left.appendChild(metaLine);
      item.appendChild(left);

      const ctrls = document.createElement('div');
      ctrls.className = 'nx-clk-alarm-ctrls';

      const pickSongsBtn = document.createElement('button');
      pickSongsBtn.type = 'button';
      pickSongsBtn.className = 'nx-clk-chip';
      pickSongsBtn.textContent = 'Songs';
      pickSongsBtn.title = 'Pick custom songs for this alarm';
      pickSongsBtn.onclick = () => {
        songPickerTargetAlarmId = al.id;
        songPickerQuery = '';
        showSongPicker = true;
        renderClockModal();
      };

      const testBtn = document.createElement('button');
      testBtn.type = 'button';
      testBtn.className = 'nx-clk-chip';
      testBtn.textContent = 'Test';
      testBtn.onclick = () => {
        closeClockModal();
        triggerAlarm(al);
      };

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = `nx-clk-switch ${al.enabled ? 'is-on' : ''}`;
      toggleBtn.setAttribute('aria-pressed', String(al.enabled));
      toggleBtn.textContent = al.enabled ? 'ON' : 'OFF';
      toggleBtn.onclick = () => {
        al.enabled = !al.enabled;
        saveAlarms();
        renderClockModal();
      };

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'nx-clk-icon-btn-sm';
      delBtn.setAttribute('aria-label', 'Delete alarm');
      delBtn.textContent = '✕';
      delBtn.onclick = () => {
        alarms = alarms.filter((x) => x.id !== al.id);
        saveAlarms();
        renderClockModal();
      };

      ctrls.appendChild(pickSongsBtn);
      ctrls.appendChild(testBtn);
      ctrls.appendChild(toggleBtn);
      ctrls.appendChild(delBtn);
      item.appendChild(ctrls);

      alarmsCard.appendChild(item);
    }
  }
  body.appendChild(alarmsCard);

  sheet.appendChild(body);
  modalOverlayEl.appendChild(sheet);
  updateLiveClockFaces();
}

function ensureClockStyles(): void {
  if (stylesInjected || typeof document === 'undefined') return;
  stylesInjected = true;
  const st = document.createElement('style');
  st.id = 'nexus-clock-styles';
  st.textContent = `
    .nx-clk-overlay {
      position: fixed; inset: 0; z-index: 2147482000;
      display: flex; align-items: flex-end; justify-content: center;
      background: rgba(0, 0, 0, 0.78); backdrop-filter: blur(8px);
      padding: 0;
    }
    @media (min-width: 640px) {
      .nx-clk-overlay { align-items: center; padding: 16px; }
    }
    .nx-clk-sheet {
      width: 100%; max-width: 560px; max-height: 90dvh;
      display: flex; flex-direction: column; overflow: hidden;
      background: #101014; color: #f4f4f5;
      border: 1px solid var(--nexus-line-mid, rgba(255,255,255,0.14));
      border-radius: 24px 24px 0 0;
      box-shadow: 0 24px 60px rgba(0,0,0,0.7);
    }
    @media (min-width: 640px) {
      .nx-clk-sheet { border-radius: 22px; }
    }
    .nx-clk-header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 14px 18px; border-bottom: 1px solid rgba(255,255,255,0.08);
    }
    .nx-clk-title { font-size: 16px; font-weight: 700; margin: 0; color: #fff; }
    .nx-clk-body {
      flex: 1; overflow-y: auto; padding: 14px 16px 24px;
      display: flex; flex-direction: column; gap: 14px;
    }
    .nx-clk-hero {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;
      padding: 16px; border-radius: 18px;
      background: linear-gradient(145deg, rgba(255,255,255,0.06), rgba(255,255,255,0.02));
      border: 1px solid var(--nexus-line-mid, rgba(255,255,255,0.12));
    }
    .nx-clk-hero-time-row { display: flex; align-items: baseline; gap: 4px; font-variant-numeric: tabular-nums; }
    .nx-clk-hero-time { font-size: 36px; font-weight: 800; letter-spacing: -0.03em; color: #fff; line-height: 1; }
    .nx-clk-hero-sec { font-size: 18px; font-weight: 600; color: rgba(212,212,216,0.65); }
    .nx-clk-hero-ampm { font-size: 13px; font-weight: 700; margin-left: 4px; color: #fbbf24; }
    .nx-clk-hero-date { margin-top: 4px; font-size: 12px; color: rgba(161,161,170,0.9); }
    .nx-clk-hero-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .nx-clk-card {
      border-radius: 16px; padding: 14px;
      background: rgba(255,255,255,0.03);
      border: 1px solid rgba(255,255,255,0.09);
      display: flex; flex-direction: column; gap: 10px;
    }
    .nx-clk-card-head {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
    }
    .nx-clk-card-title { font-size: 14px; font-weight: 700; color: #fff; }
    .nx-clk-card-sub { font-size: 11.5px; color: rgba(161,161,170,0.85); }
    .nx-clk-btn {
      min-height: 36px; padding: 0 12px; border-radius: 10px;
      border: 1px solid rgba(255,255,255,0.14); background: rgba(255,255,255,0.06);
      color: #f4f4f5; font-size: 12px; font-weight: 600; cursor: pointer;
    }
    .nx-clk-btn:hover { background: rgba(255,255,255,0.12); }
    .nx-clk-btn-primary {
      background: #fbbf24; color: #09090b; border-color: #fbbf24;
    }
    .nx-clk-btn-primary:hover { background: #fcd34d; }
    .nx-clk-chip {
      min-height: 32px; padding: 0 10px; border-radius: 9px;
      border: 1px solid rgba(255,255,255,0.13); background: rgba(255,255,255,0.05);
      color: #e4e4e7; font-size: 11.5px; font-weight: 600; cursor: pointer;
    }
    .nx-clk-chip.is-active {
      background: rgba(251,191,36,0.18); border-color: rgba(251,191,36,0.5); color: #fde68a;
    }
    .nx-clk-icon-btn {
      width: 36px; height: 36px; border-radius: 9999px; border: 1px solid rgba(255,255,255,0.12);
      background: rgba(255,255,255,0.05); color: #e4e4e7; font-size: 15px; cursor: pointer;
    }
    .nx-clk-icon-btn-sm {
      width: 30px; height: 30px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.1);
      background: transparent; color: #a1a1aa; font-size: 13px; cursor: pointer; flex-shrink: 0;
    }
    .nx-clk-icon-btn-sm:hover { color: #f87171; background: rgba(248,113,113,0.12); }
    .nx-clk-empty { font-size: 12.5px; color: rgba(161,161,170,0.85); margin: 4px 0; }
    .nx-clk-song-list { display: flex; flex-direction: column; gap: 6px; max-height: 220px; overflow-y: auto; }
    .nx-clk-added-row {
      display: flex; align-items: center; gap: 8px; padding: 6px 8px;
      border-radius: 10px; background: rgba(0,0,0,0.35); border: 1px solid rgba(255,255,255,0.07);
    }
    .nx-clk-added-main {
      flex: 1; min-width: 0; text-align: left; background: transparent; border: 0; color: inherit; cursor: pointer; padding: 2px;
    }
    .nx-clk-picker-bar { display: flex; flex-direction: column; gap: 8px; }
    .nx-clk-input {
      width: 100%; min-height: 40px; padding: 0 12px; border-radius: 10px;
      border: 1px solid rgba(255,255,255,0.14); background: #09090c; color: #fff; font-size: 13px;
    }
    .nx-clk-time-input { color-scheme: dark; font-variant-numeric: tabular-nums; font-weight: 700; }
    .nx-clk-list { display: flex; flex-direction: column; gap: 6px; }
    .nx-clk-song-row {
      display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px;
      border-radius: 12px; border: 1px solid rgba(255,255,255,0.08);
      background: rgba(255,255,255,0.02); color: #f4f4f5; text-align: left; cursor: pointer;
    }
    .nx-clk-song-row.is-selected {
      background: rgba(251,191,36,0.12); border-color: rgba(251,191,36,0.45);
    }
    .nx-clk-check {
      width: 24px; height: 24px; border-radius: 7px; flex-shrink: 0;
      display: flex; align-items: center; justify-content: center;
      border: 1px solid rgba(255,255,255,0.22); font-size: 13px; font-weight: 700;
    }
    .nx-clk-check.is-checked { background: #fbbf24; color: #09090b; border-color: #fbbf24; }
    .nx-clk-song-info { flex: 1; min-width: 0; }
    .nx-clk-song-title { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .nx-clk-song-sub { font-size: 11px; color: rgba(161,161,170,0.85); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .nx-clk-alarm-form {
      display: flex; flex-direction: column; gap: 10px; padding: 12px;
      border-radius: 12px; background: rgba(0,0,0,0.35); border: 1px solid rgba(255,255,255,0.08);
    }
    .nx-clk-form-grid { display: grid; grid-template-columns: 130px 1fr; gap: 8px; }
    .nx-clk-days-row { display: flex; flex-wrap: wrap; gap: 5px; }
    .nx-clk-day-btn {
      padding: 5px 8px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.12);
      background: rgba(255,255,255,0.04); color: #d4d4d8; font-size: 11px; font-weight: 600; cursor: pointer;
    }
    .nx-clk-day-btn.is-on { background: #fbbf24; color: #09090b; border-color: #fbbf24; }
    .nx-clk-alarm-item {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;
      padding: 10px 12px; border-radius: 12px;
      background: rgba(0,0,0,0.35); border: 1px solid rgba(255,255,255,0.09);
    }
    .nx-clk-alarm-item.is-off { opacity: 0.58; }
    .nx-clk-alarm-time { font-size: 20px; font-weight: 800; font-variant-numeric: tabular-nums; color: #fff; }
    .nx-clk-alarm-meta { font-size: 11.5px; color: rgba(161,161,170,0.9); margin-top: 2px; }
    .nx-clk-alarm-ctrls { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .nx-clk-switch {
      min-height: 32px; padding: 0 10px; border-radius: 9px; border: 1px solid rgba(255,255,255,0.15);
      background: rgba(255,255,255,0.06); color: #a1a1aa; font-size: 11px; font-weight: 800; cursor: pointer;
    }
    .nx-clk-switch.is-on { background: #10b981; border-color: #10b981; color: #052e16; }

    .nx-clk-full {
      position: fixed; inset: 0; z-index: 2147482500;
      background: #040406; color: #f4f4f5;
      display: flex; flex-direction: column; padding: 18px 20px;
    }
    .nx-clk-full-top { display: flex; justify-content: space-between; align-items: center; }
    .nx-clk-full-center {
      flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
      text-align: center; gap: 12px;
    }
    .nx-clk-full-time-row { display: flex; align-items: center; gap: 10px; font-variant-numeric: tabular-nums; }
    .nx-clk-full-time { font-size: clamp(3.4rem, 16vw, 8.5rem); font-weight: 800; line-height: 0.95; letter-spacing: -0.04em; color: #fff; }
    .nx-clk-full-side { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
    .nx-clk-full-ampm { font-size: clamp(1rem, 3vw, 1.8rem); font-weight: 800; color: #fbbf24; }
    .nx-clk-full-sec { font-size: clamp(1.1rem, 3.5vw, 2rem); font-weight: 600; color: rgba(161,161,170,0.7); }
    .nx-clk-full-date { font-size: clamp(0.95rem, 2.4vw, 1.35rem); color: rgba(212,212,216,0.85); }
    .nx-clk-full-alarm {
      margin-top: 6px; padding: 6px 12px; border-radius: 9999px;
      border: 1px solid rgba(251,191,36,0.4); background: rgba(251,191,36,0.12);
      color: #fde68a; font-size: 12px; font-weight: 600;
    }
    .nx-clk-full-np { font-size: 13px; color: rgba(161,161,170,0.9); max-width: 90vw; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .nx-clk-full-ctrls { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 8px; }

    .nx-clk-ring-overlay {
      position: fixed; inset: 0; z-index: 2147483000;
      display: flex; align-items: center; justify-content: center; padding: 20px;
      background: rgba(0, 0, 0, 0.88); backdrop-filter: blur(12px);
    }
    .nx-clk-ring-card {
      width: 100%; max-width: 380px; border-radius: 24px; padding: 26px 22px;
      background: #121216; border: 1px solid rgba(251,191,36,0.45);
      text-align: center; display: flex; flex-direction: column; align-items: center; gap: 10px;
      box-shadow: 0 24px 60px rgba(0,0,0,0.85);
    }
    .nx-clk-ring-badge {
      padding: 4px 12px; border-radius: 9999px; background: rgba(251,191,36,0.15);
      color: #fde68a; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em;
    }
    .nx-clk-ring-time { font-size: 46px; font-weight: 800; color: #fff; font-variant-numeric: tabular-nums; line-height: 1.05; }
    .nx-clk-ring-song { font-size: 13px; color: #d4d4d8; margin-bottom: 8px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .nx-clk-ring-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; width: 100%; }
  `;
  document.head.appendChild(st);
}

export function initNexusClock(nextDeps: NexusClockDeps): void {
  deps = nextDeps;
  ensureClockLoop();
  updateHeaderClocks();
  updateLiveClockFaces();
}
