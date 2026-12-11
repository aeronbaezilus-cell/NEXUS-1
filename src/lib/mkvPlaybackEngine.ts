import { installApkFetchBridge, resolveApiUrl } from './apkBridge';
import { getPreferredMseLookahead, shouldAvoidRemoteVideoUpload } from './nexusDataSaver';
import { initNexusQuickHub } from './nexusQuickHub';
import {
  clearMediaSession,
  getDefaultBatmanCoverDataUrl,
  preloadDefaultBatmanCover,
  setupMediaSessionSync,
  updateMediaSessionPosition,
} from './nexusMediaSession';
import {
  initInactivitySleep,
  registerSystemSleepHandler,
} from './nexusInactivitySleep';

installApkFetchBridge();

export interface NexusRangeBlobDescriptor {
  __nexusRangeUrl: string;
  size: number;
  type: string;
}

export interface VideoEntryLike {
  id: string;
  name: string;
  size: number;
  lastModified: number;
  mimeType?: string;
  file?: File;
  nativeUrl?: string;
  nativePath?: string;
  durationSec?: number;
  videoWidth?: number;
  videoHeight?: number;
}

export interface ProgressUpdate {
  stage: 'loading' | 'probing' | 'remuxing' | 'decoding';
  codecLabel: string;
  progress: number;
}

export interface ExtractedSubtitle {
  id: string;
  videoId: string;
  label: string;
  fileName: string;
  rawText: string;
  format: 'srt' | 'vtt' | 'ass';
  createdAt: number;
}

export interface DecodedVideoResult {
  blob?: Blob;
  streamUrl?: string;
  cleanup?: () => void;
  attachVideo?: (video: HTMLVideoElement) => () => void;
  codecRaw: string;
  codecLabel: string;
  audioCodecRaw: string;
  durationSec: number;
  width: number;
  height: number;
  mode: 'remux' | 'transcode' | 'mse-server' | 'mse-wasm';
  subtitles?: ExtractedSubtitle[];
}

export interface FFmpegLike {
  loaded: boolean;
  on(event: 'log' | 'progress', fn: (ev: { message?: string; progress?: number }) => void): void;
  off(event: 'log' | 'progress', fn: (ev: { message?: string; progress?: number }) => void): void;
  createDir(path: string): Promise<void>;
  deleteDir(path: string): Promise<void>;
  mount(fsType: unknown, options: { blobs: Array<{ name: string; data: Blob }> }, mountPoint: string): Promise<void>;
  unmount(mountPoint: string): Promise<void>;
  exec(args: string[]): Promise<number>;
  readFile(path: string): Promise<Uint8Array | string>;
  deleteFile(path: string): Promise<void>;
}

export interface BridgeDeps {
  getFile: (entry: VideoEntryLike) => Promise<File | Blob | null>;
  getFFmpeg: () => Promise<FFmpegLike>;
  workerFs: unknown;
  saveSubtitles?: (videoId: string, subs: ExtractedSubtitle[]) => Promise<void>;
  getSubtitles?: (videoId: string) => Promise<ExtractedSubtitle[]>;
}

interface ProbeAudioStream {
  streamIndex: number;
  audioIndex: number;
  codec: string;
  channels: number;
  channelLayout: string;
  language: string;
  title: string;
}

interface ProbeSubtitleStream {
  streamIndex: number;
  subIndex: number;
  codec: string;
  language: string;
  title: string;
  isText: boolean;
}

export interface ProbeResponse {
  durationSec: number;
  width: number;
  height: number;
  videoCodec: string;
  videoProfile: string;
  pixFmt: string;
  audioStreams: ProbeAudioStream[];
  subtitleStreams: ProbeSubtitleStream[];
}

const CHUNK_SIZE = 8 * 1024 * 1024;
const SEG_DURATION = 6;
export const SERVER_MAX_FILE_BYTES = 4096 * 1024 * 1024; // 4 GB
const UNSUPPORTED_BROWSER_AUDIO = new Set([
  'eac3',
  'ec3',
  'ac3',
  'dts',
  'dca',
  'truehd',
  'mlp',
  'mp2',
  'mp1',
  'wmav1',
  'wmav2',
  'wmapro',
]);

const serverSessionCache = new Map<string, { sessionId: string; probe: ProbeResponse }>();
const headerProbeCache = new Map<string, ProbeResponse>();
const headerProbeInFlight = new Map<string, Promise<ProbeResponse | null>>();
const noAudioFingerprints = new Set<string>();
const registeredAudioContexts = new Set<AudioContext>();
let cachedServerAvailable: { value: boolean; at: number } | null = null;
let serverCheckInFlight: Promise<boolean> | null = null;
let sharedUnlockedCtx: AudioContext | null = null;
let gestureUnlockInstalled = false;

function installGlobalAudioUnlock() {
  if (gestureUnlockInstalled || typeof window === 'undefined') return;
  gestureUnlockInstalled = true;
  const resumeAll = () => {
    try {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor && (!sharedUnlockedCtx || sharedUnlockedCtx.state === 'closed')) {
        sharedUnlockedCtx = new Ctor();
        registeredAudioContexts.add(sharedUnlockedCtx);
      }
    } catch {
      // ignore
    }
    for (const ctx of registeredAudioContexts) {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    }
  };
  for (const evt of ['pointerdown', 'touchend', 'click', 'keydown'] as const) {
    window.addEventListener(evt, resumeAll, { passive: true, capture: true });
  }
}

export function getUnlockedAudioContext(): AudioContext | null {
  installGlobalAudioUnlock();
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor && (!sharedUnlockedCtx || sharedUnlockedCtx.state === 'closed')) {
      sharedUnlockedCtx = new Ctor();
      registeredAudioContexts.add(sharedUnlockedCtx);
    }
    if (sharedUnlockedCtx && sharedUnlockedCtx.state === 'suspended') {
      void sharedUnlockedCtx.resume().catch(() => {});
    }
    return sharedUnlockedCtx;
  } catch {
    return null;
  }
}

export function isSharedAudioContext(ctx: AudioContext | null | undefined): boolean {
  return Boolean(ctx && sharedUnlockedCtx && ctx === sharedUnlockedCtx);
}

export function registerAudioContext(ctx: AudioContext | null | undefined) {
  if (!ctx) return;
  installGlobalAudioUnlock();
  registeredAudioContexts.add(ctx);
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

export function fileFingerprint(entry: VideoEntryLike): string {
  return `${entry.name}:${entry.size}:${entry.lastModified}`;
}

export function isMkvOrComplexVideo(entry: VideoEntryLike): boolean {
  if (entry.nativeUrl && entry.nativeUrl.includes('/api/browser/')) {
    return false;
  }
  const lower = entry.name.toLowerCase();
  if (/\.(mkv|ts|m2ts|mts|avi|wmv|flv|vob|mpg|mpeg|divx|xvid|hevc|h265|265|rmvb|rm)$/i.test(lower)) {
    return true;
  }
  if (/(x265|h\.?265|hevc|eac3|ec3|ddp|dd\+|ac3|dts|truehd|atmos)/i.test(lower)) {
    return true;
  }
  return false;
}

export function needsSoftwareAudioName(entry: VideoEntryLike): boolean {
  return /(eac3|ec3|ddp|dd\+|ac3|dts|truehd|atmos)/i.test(entry.name);
}

export function canBrowserPlayHevc(pixFmt?: string): boolean {
  if (typeof document === 'undefined') return false;
  const v = document.createElement('video');
  const is10Bit = Boolean(pixFmt && pixFmt.includes('10'));
  const codecs = is10Bit
    ? [
        'video/mp4; codecs="hvc1.2.4.L120.90, mp4a.40.2"',
        'video/mp4; codecs="hev1.2.4.L120.90, mp4a.40.2"',
        'video/mp4; codecs="hvc1.2.4.L120.90"',
        'video/mp4; codecs="hev1.2.4.L120.90"',
      ]
    : [
        'video/mp4; codecs="hvc1.1.6.L120.90, mp4a.40.2"',
        'video/mp4; codecs="hvc1.1.6.L93.B0, mp4a.40.2"',
        'video/mp4; codecs="hev1.1.6.L120.90, mp4a.40.2"',
        'video/mp4; codecs="hvc1.1.6.L120.90"',
        'video/mp4; codecs="hev1.1.6.L120.90"',
      ];

  if (typeof MediaSource !== 'undefined') {
    for (const mime of codecs) {
      try {
        if (MediaSource.isTypeSupported(mime)) return true;
      } catch {
        // ignore
      }
    }
  }
  for (const mime of codecs) {
    try {
      const r = v.canPlayType(mime);
      if (r === 'probably' || r === 'maybe') return true;
    } catch {
      // ignore
    }
  }
  return false;
}

export function canBrowserPlayMkvNatively(entry: VideoEntryLike): boolean {
  if (typeof document === 'undefined') return false;
  const lower = entry.name.toLowerCase();
  if (!lower.endsWith('.mkv')) return false;
  const v = document.createElement('video');
  try {
    if (v.canPlayType('video/x-matroska') !== '') return true;
    if (v.canPlayType('video/webm') !== '' && /Chrome|Android/i.test(navigator.userAgent || '')) {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

const nativeLoopbackCache = new Map<string, { url: string; size: number }>();

function resolveNativeAbsolutePath(entry: VideoEntryLike): string | undefined {
  if (entry.nativePath) return entry.nativePath;
  if (entry.id?.startsWith('native_ext:')) return entry.id.slice('native_ext:'.length);
  if (entry.id?.startsWith('native:')) {
    const rest = entry.id.slice('native:'.length);
    if (rest.startsWith('/')) return rest;
  }
  return undefined;
}

export async function getNativeLoopbackUrl(
  entry: VideoEntryLike,
): Promise<{ url: string; size: number } | null> {
  if (typeof window === 'undefined') return null;
  const absPath = resolveNativeAbsolutePath(entry);
  if (!absPath) return null;
  const cached = nativeLoopbackCache.get(absPath);
  if (cached) return cached;

  try {
    const cap = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            InternalStorage?: {
              getNativeStreamUrl?: (opts: {
                absolutePath: string;
              }) => Promise<{ url?: string; size?: number }>;
            };
          };
        };
      }
    ).Capacitor;
    const plugin = cap?.Plugins?.InternalStorage;
    if (plugin && typeof plugin.getNativeStreamUrl === 'function') {
      const res = await plugin.getNativeStreamUrl({ absolutePath: absPath });
      if (res?.url) {
        const info = { url: res.url, size: Number(res.size) || entry.size || 0 };
        nativeLoopbackCache.set(absPath, info);
        return info;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

export async function getVideoWorkerSource(
  entry: VideoEntryLike,
  getFile: (entry: VideoEntryLike) => Promise<File | Blob | null>,
): Promise<File | Blob | NexusRangeBlobDescriptor | null> {
  if (entry.file) return entry.file;
  const loopback = await getNativeLoopbackUrl(entry);
  if (loopback) {
    return {
      __nexusRangeUrl: loopback.url,
      size: loopback.size || entry.size || 0,
      type: entry.mimeType || 'video/x-matroska',
    };
  }
  return getFile(entry);
}

async function readEntryByteRange(
  entry: VideoEntryLike,
  getFile: (entry: VideoEntryLike) => Promise<File | Blob | null>,
  offset: number,
  length: number,
): Promise<Uint8Array | null> {
  if (length <= 0) return null;
  if (entry.file) {
    const end = Math.min(entry.file.size, offset + length);
    if (end <= offset) return null;
    return new Uint8Array(await entry.file.slice(offset, end).arrayBuffer());
  }

  const absPath = resolveNativeAbsolutePath(entry);
  if (absPath && typeof window !== 'undefined') {
    try {
      const cap = (
        window as unknown as {
          Capacitor?: {
            Plugins?: {
              InternalStorage?: {
                readFileRange?: (opts: {
                  absolutePath: string;
                  offset: number;
                  length: number;
                }) => Promise<{ base64?: string }>;
              };
            };
          };
        }
      ).Capacitor;
      const plugin = cap?.Plugins?.InternalStorage;
      if (plugin && typeof plugin.readFileRange === 'function') {
        const res = await plugin.readFileRange({
          absolutePath: absPath,
          offset,
          length,
        });
        if (res?.base64) {
          const bin = atob(res.base64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          return bytes;
        }
      }
    } catch {
      // fall through
    }
  }

  const loopback = await getNativeLoopbackUrl(entry);
  const rangeTargetUrl = loopback?.url;
  if (rangeTargetUrl) {
    try {
      const endByte = Math.max(offset, offset + length - 1);
      const res = await fetch(rangeTargetUrl, {
        headers: { Range: `bytes=${offset}-${endByte}` },
      });
      if (res.status === 206 || res.ok) {
        const buf = new Uint8Array(await res.arrayBuffer());
        return buf.length > length ? buf.subarray(0, length) : buf;
      }
    } catch {
      // fall through
    }
  }

  // Only read full blob fallback for small files (< 32 MB) so multi-GB files never OOM WebView
  if (entry.size > 0 && entry.size <= 32 * 1024 * 1024) {
    const file = await getFile(entry);
    if (file) {
      const end = Math.min(file.size, offset + length);
      if (end > offset) {
        return new Uint8Array(await file.slice(offset, end).arrayBuffer());
      }
    }
  }
  return null;
}

export async function checkServerVideoAvailable(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  const healthUrl = resolveApiUrl('/api/health');
  const proto = window.location.protocol;
  if (
    (proto === 'file:' || proto === 'capacitor:' || proto === 'content:') &&
    healthUrl.startsWith('/')
  ) {
    return false;
  }
  const now = Date.now();
  if (cachedServerAvailable && now - cachedServerAvailable.at < 20000) {
    return cachedServerAvailable.value;
  }
  if (serverCheckInFlight) return serverCheckInFlight;
  serverCheckInFlight = (async () => {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 1800);
      const res = await fetch(healthUrl, { signal: controller.signal });
      window.clearTimeout(timer);
      if (!res.ok) {
        cachedServerAvailable = { value: false, at: Date.now() };
        return false;
      }
      const data = (await res.json()) as { ok?: boolean; videoStreaming?: boolean };
      const ok = Boolean(data?.ok && data?.videoStreaming);
      cachedServerAvailable = { value: ok, at: Date.now() };
      return ok;
    } catch {
      cachedServerAvailable = { value: false, at: Date.now() };
      return false;
    } finally {
      serverCheckInFlight = null;
    }
  })();
  return serverCheckInFlight;
}

export function isKnownNoAudio(entry: VideoEntryLike | null | undefined): boolean {
  if (!entry) return false;
  return noAudioFingerprints.has(fileFingerprint(entry));
}

export async function probeVideoHeaderQuick(
  entry: VideoEntryLike,
  getFile: (entry: VideoEntryLike) => Promise<File | Blob | null>,
): Promise<ProbeResponse | null> {
  const fp = fileFingerprint(entry);
  const cached = headerProbeCache.get(fp);
  if (cached) return cached;
  const pending = headerProbeInFlight.get(fp);
  if (pending) return pending;

  const task = (async (): Promise<ProbeResponse | null> => {
    try {
      const serverReady = await checkServerVideoAvailable();
      if (!serverReady) return null;
      const sampleBytes = entry.size > 0 ? Math.min(entry.size, 512 * 1024) : 512 * 1024;
      const firstSlice = await readEntryByteRange(entry, getFile, 0, sampleBytes);
      if (!firstSlice || firstSlice.byteLength === 0) return null;

      let res = await fetch(resolveApiUrl('/api/video/probe-header'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: new Blob([firstSlice as unknown as BlobPart]),
      });
      let data = res.ok ? ((await res.json()) as { probe?: ProbeResponse }) : null;
      if (
        (!data?.probe || (!data.probe.videoCodec && data.probe.audioStreams.length === 0)) &&
        (entry.size === 0 || entry.size > sampleBytes)
      ) {
        const biggerBytes = entry.size > 0 ? Math.min(entry.size, 3 * 1024 * 1024) : 3 * 1024 * 1024;
        const biggerSlice = await readEntryByteRange(entry, getFile, 0, biggerBytes);
        if (biggerSlice && biggerSlice.byteLength > firstSlice.byteLength) {
          res = await fetch(resolveApiUrl('/api/video/probe-header'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: new Blob([biggerSlice as unknown as BlobPart]),
          });
          data = res.ok ? ((await res.json()) as { probe?: ProbeResponse }) : null;
        }
      }
      if (data?.probe) {
        headerProbeCache.set(fp, data.probe);
        if (!data.probe.audioStreams || data.probe.audioStreams.length === 0) {
          noAudioFingerprints.add(fp);
        }
        return data.probe;
      }
    } catch {
      // ignore quick probe errors
    } finally {
      headerProbeInFlight.delete(fp);
    }
    return null;
  })();

  headerProbeInFlight.set(fp, task);
  return task;
}

function bufContainsAscii(haystack: Uint8Array, needle: string): boolean {
  const nLen = needle.length;
  const codes = new Array<number>(nLen);
  for (let i = 0; i < nLen; i++) codes[i] = needle.charCodeAt(i);
  const limit = haystack.length - nLen;
  for (let i = 0; i <= limit; i++) {
    if (haystack[i] !== codes[0]) continue;
    let match = true;
    for (let j = 1; j < nLen; j++) {
      if (haystack[i + j] !== codes[j]) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

async function detectMp4NoAudioQuick(
  entry: VideoEntryLike,
  getFile: (entry: VideoEntryLike) => Promise<File | Blob | null>,
): Promise<boolean> {
  try {
    const total = entry.size || entry.file?.size || 0;
    const headSize = total > 0 ? Math.min(total, 4 * 1024 * 1024) : 4 * 1024 * 1024;
    const headBytes = await readEntryByteRange(entry, getFile, 0, headSize);
    if (headBytes && bufContainsAscii(headBytes, 'moov') && bufContainsAscii(headBytes, 'vide')) {
      return !bufContainsAscii(headBytes, 'soun');
    }
    if (total > headSize) {
      const tailStart = Math.max(0, total - 4 * 1024 * 1024);
      const tailBytes = await readEntryByteRange(entry, getFile, tailStart, total - tailStart);
      if (tailBytes && bufContainsAscii(tailBytes, 'moov') && bufContainsAscii(tailBytes, 'vide')) {
        return !bufContainsAscii(tailBytes, 'soun');
      }
    }
  } catch {
    // ignore scan errors
  }
  return false;
}

export async function checkAudioRequirementForNativeVideo(
  entry: VideoEntryLike,
  getFile: (entry: VideoEntryLike) => Promise<File | Blob | null>,
): Promise<{
  status: 'ok' | 'needs-sw-audio' | 'no-audio-track';
  codec?: string;
}> {
  const fp = fileFingerprint(entry);
  if (noAudioFingerprints.has(fp)) {
    return { status: 'no-audio-track' };
  }
  if (needsSoftwareAudioName(entry)) {
    void probeVideoHeaderQuick(entry, getFile);
    return { status: 'needs-sw-audio', codec: 'eac3' };
  }
  const probe = await probeVideoHeaderQuick(entry, getFile);
  if (probe) {
    if (!probe.audioStreams || probe.audioStreams.length === 0) {
      noAudioFingerprints.add(fp);
      return { status: 'no-audio-track' };
    }
    const primary = (probe.audioStreams[0]?.codec || '').toLowerCase();
    if (UNSUPPORTED_BROWSER_AUDIO.has(primary) || probe.audioStreams[0]?.channels > 2) {
      return { status: 'needs-sw-audio', codec: primary };
    }
    return { status: 'ok', codec: primary };
  }
  if (/\.(mp4|m4v|mov|3gp)$/i.test(entry.name)) {
    if (await detectMp4NoAudioQuick(entry, getFile)) {
      noAudioFingerprints.add(fp);
      return { status: 'no-audio-track' };
    }
  }
  return { status: 'ok' };
}

export async function decodeWasmAudioSegment(params: {
  ffmpeg: FFmpegLike;
  inputPath: string;
  outPath: string;
  startSec: number;
  lenSec: number;
  audioStreamIndex: number;
  durationSec: number;
  ctx: AudioContext;
  isDestroyed: () => boolean;
}): Promise<{ start: number; end: number; buffer: AudioBuffer } | null> {
  const { ffmpeg, inputPath, outPath, startSec, lenSec, audioStreamIndex, durationSec, ctx, isDestroyed } = params;
  const sampleRate = 48000;
  const logs: string[] = [];
  const onLog = ({ message }: { message?: string }) => {
    if (message && !message.includes('Aborted()')) logs.push(message);
  };
  ffmpeg.on('log', onLog);

  const runAttempt = async (
    fastSeek: boolean,
    useAresample: boolean,
    explicitTrackMap: boolean,
  ): Promise<Uint8Array | null> => {
    const mapSpec = explicitTrackMap ? `0:a:${audioStreamIndex}?` : '0:a?';
    const baseArgs = fastSeek
      ? [
          '-hide_banner',
          '-loglevel',
          'error',
          '-err_detect',
          'ignore_err',
          '-probesize',
          '12000000',
          '-analyzeduration',
          '4000000',
          '-ss',
          startSec.toFixed(6),
          '-i',
          inputPath,
          '-t',
          lenSec.toFixed(6),
          '-map',
          mapSpec,
          '-vn',
          '-sn',
          '-dn',
        ]
      : [
          '-hide_banner',
          '-loglevel',
          'error',
          '-err_detect',
          'ignore_err',
          '-probesize',
          '15000000',
          '-analyzeduration',
          '5000000',
          '-i',
          inputPath,
          '-ss',
          startSec.toFixed(6),
          '-t',
          lenSec.toFixed(6),
          '-map',
          mapSpec,
          '-vn',
          '-sn',
          '-dn',
        ];
    if (useAresample) {
      baseArgs.push('-af', 'aresample=async=1');
    }
    baseArgs.push('-ac', '2', '-ar', String(sampleRate), '-f', 'f32le', outPath);

    const code = await ffmpeg.exec(baseArgs);
    if (isDestroyed() || code !== 0) {
      await ffmpeg.deleteFile(outPath).catch(() => {});
      return null;
    }
    const raw = await ffmpeg.readFile(outPath);
    await ffmpeg.deleteFile(outPath).catch(() => {});
    if (!(raw instanceof Uint8Array) || raw.byteLength < 8) {
      return null;
    }
    return raw;
  };

  try {
    let data = await runAttempt(true, true, true);
    if (!data && !isDestroyed()) {
      data = await runAttempt(true, false, true);
    }
    if (!data && !isDestroyed()) {
      data = await runAttempt(true, false, false);
    }
    if (!data && !isDestroyed() && startSec < 60) {
      data = await runAttempt(false, false, true);
    }
    if (!data && !isDestroyed() && startSec < 60) {
      data = await runAttempt(false, false, false);
    }
    if (isDestroyed()) return null;

    if (!data || data.byteLength < 8) {
      if (startSec + lenSec >= (durationSec || Number.POSITIVE_INFINITY) - 0.15) {
        const frames = Math.max(1, Math.round(lenSec * sampleRate));
        return {
          start: startSec,
          end: startSec + frames / sampleRate,
          buffer: ctx.createBuffer(2, frames, sampleRate),
        };
      }
      if (logs.length > 0) {
        console.warn('[KuroDeck Audio WASM]', logs.slice(-4).join(' | '));
      }
      return null;
    }

    const floats = new Float32Array(data.byteLength >> 2);
    new Uint8Array(floats.buffer).set(data.subarray(0, floats.length * 4));
    const samples = floats.length >> 1;
    if (samples < 1) return null;
    const buffer = ctx.createBuffer(2, samples, sampleRate);
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);
    for (let i = 0, j = 0; i < samples; i += 1, j += 2) {
      left[i] = floats[j];
      right[i] = floats[j + 1];
    }
    return {
      start: startSec,
      end: startSec + samples / sampleRate,
      buffer,
    };
  } catch (err) {
    if (logs.length > 0 || err) {
      console.warn('[KuroDeck Audio WASM] exception:', err, logs.slice(-4).join(' | '));
    }
    return null;
  } finally {
    ffmpeg.off('log', onLog);
    await ffmpeg.deleteFile(outPath).catch(() => {});
  }
}

async function uploadChunkWithRetry(
  sessionId: string,
  offset: number,
  chunk: Blob,
  signal?: AbortSignal,
): Promise<void> {
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    try {
      const res = await fetch(
        resolveApiUrl(`/api/video/session/${encodeURIComponent(sessionId)}/chunk?offset=${offset}`),
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: chunk,
          signal,
        },
      );
      if (res.ok) return;
      lastErr = new Error(`Chunk upload failed (${res.status})`);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || signal?.aborted) throw err;
      lastErr = err instanceof Error ? err : new Error('Chunk upload error');
    }
    await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
  }
  throw lastErr || new Error('Chunk upload failed');
}

export async function uploadToServerSession(
  entry: VideoEntryLike,
  file: Blob,
  signal: AbortSignal | undefined,
  onProgress?: (p: ProgressUpdate) => void,
): Promise<{ sessionId: string; probe: ProbeResponse }> {
  const fp = fileFingerprint(entry);
  const cached = serverSessionCache.get(fp);
  if (cached) {
    return cached;
  }

  onProgress?.({ stage: 'loading', codecLabel: 'Connecting Stream Engine', progress: 4 });
  const initRes = await fetch(resolveApiUrl('/api/video/session'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      fingerprint: fp,
      fileName: entry.name,
      size: file.size,
    }),
  });
  if (!initRes.ok) {
    throw new Error(`Upload init failed (${initRes.status})`);
  }
  const initData = (await initRes.json()) as {
    sessionId: string;
    alreadyUploaded: boolean;
    probe: ProbeResponse | null;
  };

  if (initData.alreadyUploaded && initData.probe) {
    const result = { sessionId: initData.sessionId, probe: initData.probe };
    serverSessionCache.set(fp, result);
    return result;
  }

  const total = file.size;
  const offsets: number[] = [];
  for (let off = 0; off < total; off += CHUNK_SIZE) {
    offsets.push(off);
  }
  let completedBytes = 0;
  let nextIdx = 0;
  const concurrency = Math.min(6, offsets.length || 1);

  const worker = async () => {
    while (nextIdx < offsets.length) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const idx = nextIdx++;
      const off = offsets[idx];
      const end = Math.min(total, off + CHUNK_SIZE);
      const chunk = file.slice(off, end);
      await uploadChunkWithRetry(initData.sessionId, off, chunk, signal);
      completedBytes += end - off;
      const pct = Math.min(55, Math.max(5, Math.round((completedBytes / total) * 50) + 5));
      onProgress?.({ stage: 'loading', codecLabel: 'Streaming File to Decoder', progress: pct });
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  onProgress?.({ stage: 'probing', codecLabel: 'Inspecting MKV / Codecs', progress: 58 });
  const compRes = await fetch(
    resolveApiUrl(`/api/video/session/${encodeURIComponent(initData.sessionId)}/complete`),
    { method: 'POST', signal },
  );
  if (!compRes.ok) {
    throw new Error(`Media probe failed (${compRes.status})`);
  }
  const compData = (await compRes.json()) as { probe: ProbeResponse };
  const result = { sessionId: initData.sessionId, probe: compData.probe };
  serverSessionCache.set(fp, result);
  return result;
}

async function extractServerSubtitles(
  sessionId: string,
  entryId: string,
  probe: ProbeResponse,
  signal?: AbortSignal,
): Promise<ExtractedSubtitle[]> {
  const subs: ExtractedSubtitle[] = [];
  for (const s of probe.subtitleStreams.slice(0, 6)) {
    if (!s.isText) continue;
    try {
      const res = await fetch(
        resolveApiUrl(`/api/video/session/${encodeURIComponent(sessionId)}/subtitle/${s.streamIndex}?format=srt`),
        { signal },
      );
      if (!res.ok) continue;
      const rawText = await res.text();
      if (!rawText.trim()) continue;
      const labelParts = [s.title, s.language !== 'und' ? s.language.toUpperCase() : ''].filter(Boolean);
      const label = labelParts.length > 0 ? `${labelParts.join(' · ')} (Embedded)` : `Track ${s.subIndex + 1} (Embedded)`;
      subs.push({
        id: `mkvsub:${entryId}:${s.streamIndex}`,
        videoId: entryId,
        label,
        fileName: `${label}.srt`,
        rawText,
        format: 'srt',
        createdAt: Date.now(),
      });
    } catch {
      // skip unreadable sub track
    }
  }
  return subs;
}

function formatCodecLabel(codecRaw: string): string {
  const c = codecRaw.toLowerCase();
  if (c === 'hevc' || c === 'h265') return 'H.265 / x265 (HEVC)';
  if (c === 'h264' || c === 'avc') return 'H.264 (AVC)';
  if (c === 'av1') return 'AV1';
  if (c === 'vp9') return 'VP9';
  return c ? c.toUpperCase() : 'Universal Video';
}

function createServerMseController(
  sessionId: string,
  durationSec: number,
  hevc: boolean,
  pixFmt: string,
  audioTrack: number,
): {
  streamUrl: string;
  attachVideo: (video: HTMLVideoElement) => () => void;
  cleanup: () => void;
} {
  const mediaSource = new MediaSource();
  const streamUrl = URL.createObjectURL(mediaSource);
  let destroyed = false;
  let sourceBuffer: SourceBuffer | null = null;
  let fetchAbort: AbortController | null = null;
  let pumping = false;
  let currentVideo: HTMLVideoElement | null = null;
  const loadedStarts = new Set<number>();
  const totalDuration = durationSec > 0 ? durationSec : 0;

  const hevcMime = pixFmt.includes('10')
    ? 'video/mp4; codecs="hvc1.2.4.L120.90, mp4a.40.2"'
    : 'video/mp4; codecs="hvc1.1.6.L120.90, mp4a.40.2"';

  const mimeCandidates = hevc
    ? [hevcMime, 'video/mp4; codecs="hvc1.1.6.L120.90, mp4a.40.2"', 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"']
    : ['video/mp4; codecs="avc1.42E01E, mp4a.40.2"', 'video/mp4; codecs="avc1.640028, mp4a.40.2"'];

  const mimeType =
    mimeCandidates.find((m) => {
      try {
        return MediaSource.isTypeSupported(m);
      } catch {
        return false;
      }
    }) || 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"';

  const waitForBufferIdle = (sb: SourceBuffer) =>
    new Promise<void>((resolve) => {
      if (!sb.updating) {
        resolve();
        return;
      }
      const onEnd = () => {
        sb.removeEventListener('updateend', onEnd);
        resolve();
      };
      sb.addEventListener('updateend', onEnd);
    });

  const isTimeBuffered = (t: number): boolean => {
    if (!sourceBuffer) return false;
    try {
      const b = sourceBuffer.buffered;
      for (let i = 0; i < b.length; i++) {
        if (t >= b.start(i) - 0.25 && t <= b.end(i) - 0.5) return true;
      }
    } catch {
      return false;
    }
    return false;
  };

  const pumpAround = async (anchorTime: number) => {
    if (destroyed || pumping || !sourceBuffer || mediaSource.readyState !== 'open') return;
    pumping = true;
    try {
      const startSlot = Math.max(0, Math.floor(anchorTime / SEG_DURATION) * SEG_DURATION);
      const lookahead = getPreferredMseLookahead();
      const slots: number[] = [];
      for (let i = 0; i < lookahead; i++) {
        slots.push(startSlot + SEG_DURATION * i);
      }

      for (const slot of slots) {
        if (destroyed || mediaSource.readyState !== 'open') break;
        if (totalDuration > 0 && slot >= totalDuration) break;
        if (loadedStarts.has(slot) && isTimeBuffered(slot + 1)) continue;

        fetchAbort = new AbortController();
        const segDur =
          totalDuration > 0 ? Math.min(SEG_DURATION, Math.max(1, totalDuration - slot)) : SEG_DURATION;
        const url = resolveApiUrl(
          `/api/video/session/${encodeURIComponent(sessionId)}/segment?start=${slot}&duration=${segDur.toFixed(2)}&hevc=${hevc ? '1' : '0'}&audioTrack=${audioTrack}`,
        );
        const res = await fetch(url, { signal: fetchAbort.signal });
        if (!res.ok) break;
        const arr = await res.arrayBuffer();
        if (destroyed || mediaSource.readyState !== 'open' || !sourceBuffer) break;

        await waitForBufferIdle(sourceBuffer);
        if (destroyed || mediaSource.readyState !== 'open') break;

        try {
          if (sourceBuffer.mode !== 'segments') {
            sourceBuffer.mode = 'segments';
          }
        } catch {
          // ignore
        }
        sourceBuffer.timestampOffset = slot;
        sourceBuffer.appendBuffer(arr);
        await waitForBufferIdle(sourceBuffer);
        loadedStarts.add(slot);

        const nowTime = currentVideo?.currentTime ?? anchorTime;
        if (nowTime > 40 && sourceBuffer && !sourceBuffer.updating) {
          try {
            const b = sourceBuffer.buffered;
            if (b.length > 0 && b.start(0) < nowTime - 32) {
              sourceBuffer.remove(b.start(0), nowTime - 28);
              await waitForBufferIdle(sourceBuffer);
            }
          } catch {
            // ignore
          }
        }
      }

      if (
        !destroyed &&
        mediaSource.readyState === 'open' &&
        totalDuration > 0 &&
        startSlot + SEG_DURATION >= totalDuration &&
        sourceBuffer &&
        !sourceBuffer.updating
      ) {
        try {
          mediaSource.endOfStream();
        } catch {
          // ignore
        }
      }
    } catch {
      // aborted or transient
    } finally {
      pumping = false;
    }
  };

  mediaSource.addEventListener('sourceopen', () => {
    if (destroyed) return;
    try {
      sourceBuffer = mediaSource.addSourceBuffer(mimeType);
      if (totalDuration > 0 && Number.isFinite(totalDuration)) {
        mediaSource.duration = totalDuration;
      }
      void pumpAround(currentVideo?.currentTime || 0);
    } catch {
      // ignore
    }
  });

  const attachVideo = (video: HTMLVideoElement) => {
    currentVideo = video;
    const onTimeOrSeek = () => {
      void pumpAround(video.currentTime || 0);
    };
    const onSeeking = () => {
      if (fetchAbort) {
        fetchAbort.abort();
        fetchAbort = null;
      }
      pumping = false;
      void pumpAround(video.currentTime || 0);
    };
    video.addEventListener('timeupdate', onTimeOrSeek);
    video.addEventListener('seeking', onSeeking);
    return () => {
      video.removeEventListener('timeupdate', onTimeOrSeek);
      video.removeEventListener('seeking', onSeeking);
    };
  };

  const cleanup = () => {
    destroyed = true;
    if (fetchAbort) {
      fetchAbort.abort();
      fetchAbort = null;
    }
    try {
      if (mediaSource.readyState === 'open') {
        mediaSource.endOfStream();
      }
    } catch {
      // ignore
    }
    URL.revokeObjectURL(streamUrl);
  };

  return { streamUrl, attachVideo, cleanup };
}

function parseClockToSec(raw: string): number {
  const parts = raw.trim().split(':');
  if (parts.length !== 3) return 0;
  return (Number(parts[0]) || 0) * 3600 + (Number(parts[1]) || 0) * 60 + (Number(parts[2]) || 0);
}

function parseProbeLogs(logs: string[]) {
  let durationSec = 0;
  let width = 0;
  let height = 0;
  let videoCodec = '';
  let pixFmt = '';
  let audioCodec = '';
  let hasAudio = false;
  const subStreams: Array<{ index: string; codec: string; lang: string }> = [];

  for (const line of logs) {
    if (durationSec <= 0) {
      const dm = line.match(/Duration:\s*(\d{2}:\d{2}:\d{2}(?:\.\d+)?)/i);
      if (dm) durationSec = parseClockToSec(dm[1]);
    }
    if (!videoCodec && /Stream\s+#\d+:\d+.*Video:/i.test(line)) {
      const cm = line.match(/Video:\s*([a-zA-Z0-9_-]+)/i);
      if (cm) videoCodec = cm[1].toLowerCase();
      const pm = line.match(/,\s*(yuv[a-z0-9]+)/i);
      if (pm) pixFmt = pm[1].toLowerCase();
      const dim = line.match(/,\s*(\d{2,5})x(\d{2,5})(?:[\s,[\]]|$)/);
      if (dim) {
        width = parseInt(dim[1], 10) || 0;
        height = parseInt(dim[2], 10) || 0;
      }
    }
    if (!hasAudio && /Stream\s+#\d+:\d+.*Audio:/i.test(line)) {
      hasAudio = true;
      const cm = line.match(/Audio:\s*([a-zA-Z0-9_-]+)/i);
      if (cm) audioCodec = cm[1].toLowerCase();
    }
    const sm = line.match(/Stream\s+#0:(\d+)(?:\(([^)]+)\))?:\s*Subtitle:\s*([a-zA-Z0-9_-]+)/i);
    if (sm) {
      subStreams.push({
        index: sm[1],
        lang: sm[2] || 'und',
        codec: sm[3].toLowerCase(),
      });
    }
  }
  return { durationSec, width, height, videoCodec, pixFmt, audioCodec, hasAudio, subStreams };
}

async function runSegmentedWasmMse(
  entry: VideoEntryLike,
  file: Blob | NexusRangeBlobDescriptor,
  deps: BridgeDeps,
  opts: {
    forceTranscode?: boolean;
    signal?: AbortSignal;
    onProgress?: (p: ProgressUpdate) => void;
  },
): Promise<DecodedVideoResult> {
  const ffmpeg = await deps.getFFmpeg();
  if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

  const ext = (entry.name.split('.').pop() || 'mkv').replace(/[^a-z0-9]/gi, '') || 'mkv';
  const mountDir = `/mse_in_${Date.now()}`;
  const inputPath = `${mountDir}/input.${ext}`;

  await ffmpeg.createDir(mountDir).catch(() => {});
  await ffmpeg.mount(
    deps.workerFs,
    { blobs: [{ name: `input.${ext}`, data: file as unknown as Blob }] },
    mountDir,
  );

  const logs: string[] = [];
  const onLog = ({ message }: { message?: string }) => {
    if (message) logs.push(message);
  };
  ffmpeg.on('log', onLog);

  opts.onProgress?.({ stage: 'probing', codecLabel: 'Inspecting Stream', progress: 12 });
  await ffmpeg.exec(['-hide_banner', '-probesize', '20000000', '-analyzeduration', '5000000', '-i', inputPath]);
  ffmpeg.off('log', onLog);

  const probe = parseProbeLogs(logs);
  if (!probe.videoCodec) {
    await ffmpeg.unmount(mountDir).catch(() => {});
    await ffmpeg.deleteDir(mountDir).catch(() => {});
    throw new Error('No decodable video stream found in this file.');
  }

  const extractedSubs: ExtractedSubtitle[] = [];
  for (const s of probe.subStreams.slice(0, 4)) {
    if (!['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text'].includes(s.codec)) continue;
    const subOut = `/sub_${Date.now()}_${s.index}.srt`;
    try {
      const code = await ffmpeg.exec([
        '-hide_banner',
        '-y',
        '-i',
        inputPath,
        '-map',
        `0:${s.index}`,
        '-f',
        'srt',
        subOut,
      ]);
      if (code === 0) {
        const raw = await ffmpeg.readFile(subOut);
        const text = typeof raw === 'string' ? raw : new TextDecoder('utf-8').decode(raw);
        if (text.trim()) {
          const label =
            s.lang !== 'und'
              ? `${s.lang.toUpperCase()} (Embedded)`
              : `Embedded Track ${s.index}`;
          extractedSubs.push({
            id: `mkvsub:${entry.id}:${s.index}`,
            videoId: entry.id,
            label,
            fileName: `${label}.srt`,
            rawText: text,
            format: 'srt',
            createdAt: Date.now(),
          });
        }
      }
    } catch {
      // ignore
    } finally {
      await ffmpeg.deleteFile(subOut).catch(() => {});
    }
  }

  const canCopyHevc =
    !opts.forceTranscode &&
    (probe.videoCodec === 'h264' ||
      (probe.videoCodec === 'hevc' && canBrowserPlayHevc(probe.pixFmt)));

  const mediaSource = new MediaSource();
  const streamUrl = URL.createObjectURL(mediaSource);
  let destroyed = false;
  let sourceBuffer: SourceBuffer | null = null;
  let pumping = false;
  let currentVideo: HTMLVideoElement | null = null;
  const loadedStarts = new Set<number>();

  const hevcMime = probe.pixFmt.includes('10')
    ? 'video/mp4; codecs="hvc1.2.4.L120.90, mp4a.40.2"'
    : 'video/mp4; codecs="hvc1.1.6.L120.90, mp4a.40.2"';

  const mime =
    canCopyHevc && probe.videoCodec === 'hevc'
      ? hevcMime
      : 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"';

  const waitForIdle = (sb: SourceBuffer) =>
    new Promise<void>((resolve) => {
      if (!sb.updating) {
        resolve();
        return;
      }
      const fn = () => {
        sb.removeEventListener('updateend', fn);
        resolve();
      };
      sb.addEventListener('updateend', fn);
    });

  const isBuffered = (t: number) => {
    if (!sourceBuffer) return false;
    try {
      const b = sourceBuffer.buffered;
      for (let i = 0; i < b.length; i++) {
        if (t >= b.start(i) - 0.25 && t <= b.end(i) - 0.5) return true;
      }
    } catch {
      return false;
    }
    return false;
  };

  let segCounter = 0;
  const pumpWasm = async (anchor: number) => {
    if (destroyed || pumping || !sourceBuffer || mediaSource.readyState !== 'open') return;
    pumping = true;
    try {
      const startSlot = Math.max(0, Math.floor(anchor / SEG_DURATION) * SEG_DURATION);
      const lookahead = Math.min(2, Math.max(1, getPreferredMseLookahead()));
      const slots = lookahead === 1 ? [startSlot] : [startSlot, startSlot + SEG_DURATION];
      for (const slot of slots) {
        if (destroyed || mediaSource.readyState !== 'open') break;
        if (probe.durationSec > 0 && slot >= probe.durationSec) break;
        if (loadedStarts.has(slot) && isBuffered(slot + 1)) continue;

        const outSeg = `/seg_${segCounter++}.mp4`;
        const segDur =
          probe.durationSec > 0
            ? Math.min(SEG_DURATION, Math.max(1, probe.durationSec - slot))
            : SEG_DURATION;

        const args = [
          '-hide_banner',
          '-probesize',
          '20000000',
          '-analyzeduration',
          '5000000',
          '-ss',
          slot.toFixed(3),
          '-i',
          inputPath,
          '-t',
          segDur.toFixed(3),
          '-map',
          '0:v:0',
        ];
        if (probe.hasAudio) {
          args.push('-map', '0:a:0?');
        } else {
          args.push('-an');
        }
        if (canCopyHevc) {
          args.push('-c:v', 'copy');
          if (probe.videoCodec === 'hevc') args.push('-tag:v', 'hvc1');
        } else {
          args.push(
            '-vf',
            probe.width > 1280
              ? 'scale=1280:-2,format=yuv420p'
              : 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p',
            '-c:v',
            'libx264',
            '-preset',
            'ultrafast',
            '-crf',
            '23',
            '-pix_fmt',
            'yuv420p',
          );
        }
        if (probe.hasAudio) {
          args.push('-c:a', 'aac', '-ac', '2', '-b:a', '160k');
        }
        args.push('-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', outSeg);

        const code = await ffmpeg.exec(args);
        if (code !== 0) {
          await ffmpeg.deleteFile(outSeg).catch(() => {});
          break;
        }
        const data = await ffmpeg.readFile(outSeg);
        await ffmpeg.deleteFile(outSeg).catch(() => {});
        if (!(data instanceof Uint8Array) || data.byteLength < 64) break;
        const copy = new Uint8Array(data.byteLength);
        copy.set(data);

        if (destroyed || mediaSource.readyState !== 'open' || !sourceBuffer) break;
        await waitForIdle(sourceBuffer);
        if (destroyed || mediaSource.readyState !== 'open') break;
        try {
          if (sourceBuffer.mode !== 'segments') sourceBuffer.mode = 'segments';
        } catch {
          // ignore
        }
        sourceBuffer.timestampOffset = slot;
        sourceBuffer.appendBuffer(copy.buffer);
        await waitForIdle(sourceBuffer);
        loadedStarts.add(slot);

        const nowTime = currentVideo?.currentTime ?? anchor;
        if (nowTime > 32 && sourceBuffer && !sourceBuffer.updating) {
          try {
            const b = sourceBuffer.buffered;
            if (b.length > 0 && b.start(0) < nowTime - 24) {
              sourceBuffer.remove(b.start(0), nowTime - 20);
              await waitForIdle(sourceBuffer);
            }
          } catch {
            // ignore
          }
        }
      }
    } finally {
      pumping = false;
    }
  };

  mediaSource.addEventListener('sourceopen', () => {
    if (destroyed) return;
    try {
      sourceBuffer = mediaSource.addSourceBuffer(mime);
      if (probe.durationSec > 0 && Number.isFinite(probe.durationSec)) {
        mediaSource.duration = probe.durationSec;
      }
      void pumpWasm(currentVideo?.currentTime || 0);
    } catch {
      // ignore
    }
  });

  opts.onProgress?.({ stage: 'remuxing', codecLabel: formatCodecLabel(probe.videoCodec), progress: 100 });

  return {
    streamUrl,
    codecRaw: probe.videoCodec,
    codecLabel: formatCodecLabel(probe.videoCodec),
    audioCodecRaw: probe.audioCodec,
    durationSec: probe.durationSec,
    width: probe.width,
    height: probe.height,
    mode: 'mse-wasm',
    subtitles: extractedSubs,
    attachVideo: (video: HTMLVideoElement) => {
      currentVideo = video;
      const onTick = () => void pumpWasm(video.currentTime || 0);
      const onSeek = () => {
        pumping = false;
        void pumpWasm(video.currentTime || 0);
      };
      video.addEventListener('timeupdate', onTick);
      video.addEventListener('seeking', onSeek);
      return () => {
        video.removeEventListener('timeupdate', onTick);
        video.removeEventListener('seeking', onSeek);
      };
    },
    cleanup: () => {
      destroyed = true;
      URL.revokeObjectURL(streamUrl);
      void ffmpeg.unmount(mountDir).catch(() => {});
      void ffmpeg.deleteDir(mountDir).catch(() => {});
    },
  };
}

export async function decodeOrStreamVideo(
  entry: VideoEntryLike,
  opts: {
    forceTranscode?: boolean;
    signal?: AbortSignal;
    onProgress?: (p: ProgressUpdate) => void;
  },
  deps: BridgeDeps,
): Promise<DecodedVideoResult | null> {
  const workerSource = await getVideoWorkerSource(entry, deps.getFile);
  if (!workerSource) {
    throw new Error('Could not read video file from storage.');
  }

  const isLocalNativeLoopback =
    typeof workerSource === 'object' && '__nexusRangeUrl' in workerSource;
  const serverReady = await checkServerVideoAvailable();
  const avoidUpload = shouldAvoidRemoteVideoUpload() || isLocalNativeLoopback;

  if (serverReady && !avoidUpload && workerSource instanceof Blob && workerSource.size <= SERVER_MAX_FILE_BYTES) {
    const { sessionId, probe } = await uploadToServerSession(
      entry,
      workerSource,
      opts.signal,
      opts.onProgress,
    );

    const subtitles = await extractServerSubtitles(sessionId, entry.id, probe, opts.signal);
    if (subtitles.length > 0 && deps.saveSubtitles && deps.getSubtitles) {
      const existing = await deps.getSubtitles(entry.id).catch(() => []);
      const existingIds = new Set(existing.map((s) => s.id));
      const merged = [...subtitles.filter((s) => !existingIds.has(s.id)), ...existing];
      await deps.saveSubtitles(entry.id, merged).catch(() => {});
    }

    const hevcSupported =
      !opts.forceTranscode &&
      (probe.videoCodec !== 'hevc' || canBrowserPlayHevc(probe.pixFmt));

    const codecLabel = formatCodecLabel(probe.videoCodec);
    const primaryAudioCodec = probe.audioStreams[0]?.codec || '';

    if (hevcSupported) {
      opts.onProgress?.({
        stage: 'remuxing',
        codecLabel: `${codecLabel} + Stereo AAC`,
        progress: 62,
      });

      const prepRes = await fetch(
        resolveApiUrl(`/api/video/session/${encodeURIComponent(sessionId)}/prepare-remux?hevc=1&audioTrack=0`),
        { method: 'POST', signal: opts.signal },
      );
      if (!prepRes.ok) {
        throw new Error(`Remux start failed (${prepRes.status})`);
      }

      while (true) {
        if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        const pollRes = await fetch(
          resolveApiUrl(`/api/video/session/${encodeURIComponent(sessionId)}/prepare-remux?hevc=1&audioTrack=0`),
          { method: 'POST', signal: opts.signal },
        );
        const pollData = (await pollRes.json()) as {
          status: 'running' | 'ready' | 'error';
          progress: number;
          url?: string;
          error?: string;
        };
        if (pollData.status === 'ready' && pollData.url) {
          opts.onProgress?.({ stage: 'remuxing', codecLabel, progress: 100 });
          return {
            streamUrl: resolveApiUrl(pollData.url),
            codecRaw: probe.videoCodec,
            codecLabel,
            audioCodecRaw: primaryAudioCodec,
            durationSec: probe.durationSec,
            width: probe.width,
            height: probe.height,
            mode: 'remux',
            subtitles,
          };
        }
        if (pollData.status === 'error') {
          throw new Error(pollData.error || 'Server remux failed');
        }
        const pct = Math.min(99, 62 + Math.round((pollData.progress || 0) * 0.37));
        opts.onProgress?.({
          stage: 'remuxing',
          codecLabel: `${codecLabel} (Copying Video · Converting Audio)`,
          progress: pct,
        });
        await new Promise((r) => setTimeout(r, 180));
      }
    }

    if (typeof MediaSource !== 'undefined') {
      opts.onProgress?.({ stage: 'decoding', codecLabel: 'H.264 Stream Engine', progress: 100 });
      const mse = createServerMseController(sessionId, probe.durationSec, false, probe.pixFmt, 0);
      return {
        streamUrl: mse.streamUrl,
        attachVideo: mse.attachVideo,
        cleanup: mse.cleanup,
        codecRaw: probe.videoCodec,
        codecLabel: `${codecLabel} → H.264`,
        audioCodecRaw: primaryAudioCodec,
        durationSec: probe.durationSec,
        width: probe.width,
        height: probe.height,
        mode: 'mse-server',
        subtitles,
      };
    }
  }

  const totalSize = workerSource.size || entry.size || 0;
  if (
    typeof MediaSource !== 'undefined' &&
    (totalSize > 32 * 1024 * 1024 || isMkvOrComplexVideo(entry))
  ) {
    const res = await runSegmentedWasmMse(entry, workerSource, deps, opts);
    if (res.subtitles && res.subtitles.length > 0 && deps.saveSubtitles && deps.getSubtitles) {
      const existing = await deps.getSubtitles(entry.id).catch(() => []);
      const existingIds = new Set(existing.map((s) => s.id));
      const merged = [...res.subtitles.filter((s) => !existingIds.has(s.id)), ...existing];
      await deps.saveSubtitles(entry.id, merged).catch(() => {});
    }
    return res;
  }

  return null;
}

export function syncActiveMediaSession(opts: Parameters<typeof setupMediaSessionSync>[0]) {
  setupMediaSessionSync(opts);
}

export function attachGlobalBridge() {
  if (typeof window === 'undefined') return;
  installGlobalAudioUnlock();
  initInactivitySleep();
  initNexusQuickHub();
  preloadDefaultBatmanCover();

  const existing = ((window as unknown as Record<string, unknown>).__KURODECK_VIDEO_BRIDGE__ ||
    {}) as Record<string, unknown>;

  (window as unknown as Record<string, unknown>).__KURODECK_VIDEO_BRIDGE__ = {
    ...existing,
    isMkvOrComplexVideo,
    needsSoftwareAudioName,
    canBrowserPlayHevc,
    canBrowserPlayMkvNatively,
    checkServerVideoAvailable,
    isKnownNoAudio,
    checkAudioRequirementForNativeVideo,
    decodeWasmAudioSegment,
    getUnlockedAudioContext,
    isSharedAudioContext,
    registerAudioContext,
    decodeOrStreamVideo,
    getVideoWorkerSource,
    getNativeLoopbackUrl,
    probeVideoHeaderQuick,
    shouldAvoidRemoteVideoUpload,
    syncActiveMediaSession,
    updateMediaSessionPosition,
    clearMediaSession,
    getDefaultCoverDataUrl: getDefaultBatmanCoverDataUrl,
    registerSystemSleepHandler,
  };
}

attachGlobalBridge();
