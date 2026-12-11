import { resolveApiUrl } from './apkBridge';
import { shouldAvoidRemoteVideoUpload } from './nexusDataSaver';
import {
  checkServerVideoAvailable,
  getVideoWorkerSource,
  probeVideoHeaderQuick,
  SERVER_MAX_FILE_BYTES,
  uploadToServerSession,
  type ProbeResponse,
  type VideoEntryLike,
} from './mkvPlaybackEngine';

export interface VideoToMp3Entry {
  id: string;
  name: string;
  size: number;
  lastModified: number;
  mimeType?: string;
  extension?: string;
  folderPath?: string;
  nativePath?: string;
  nativeUrl?: string;
  durationSec?: number;
  file?: File;
}

export interface VideoToMp3Deps {
  getVideoEntries: () => VideoToMp3Entry[];
  getVideoDuration?: (id: string) => number;
  getVideoFile?: (entry: VideoToMp3Entry) => Promise<File | Blob | null>;
  saveToSongsFolder?: (folderName: string, files: FileList) => void;
  onAfterSaveSong?: () => void;
  onToast?: (msg: string) => void;
}

type BitrateOption = '128k' | '192k' | '256k' | '320k';

interface SelectedSource {
  kind: 'library' | 'device';
  entry: VideoEntryLike;
  folderLabel?: string;
  durationSec?: number;
}

interface ConversionResult {
  file: File;
  objectUrl: string;
  bitrate: BitrateOption;
  sizeBytes: number;
}

const STYLE_ID = 'nexus-v2mp3-styles';

function ensureStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nv2m-backdrop {
      position: fixed;
      inset: 0;
      z-index: 95;
      background: rgba(6, 7, 10, 0.86);
      backdrop-filter: blur(22px) saturate(110%);
      -webkit-backdrop-filter: blur(22px) saturate(110%);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 14px;
      color: #f4f4f5;
      font-family: Inter, system-ui, -apple-system, sans-serif;
    }
    .nv2m-panel {
      width: 100%;
      max-width: 560px;
      max-height: min(90dvh, 760px);
      display: flex;
      flex-direction: column;
      border-radius: 22px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.16));
      background: rgba(12, 13, 17, 0.94);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.72);
      overflow: hidden;
    }
    .nv2m-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 16px;
      border-bottom: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.1));
      flex-shrink: 0;
    }
    .nv2m-head-left {
      display: flex;
      align-items: center;
      gap: 11px;
      min-width: 0;
    }
    .nv2m-head-icon {
      width: 38px;
      height: 38px;
      border-radius: 11px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.16));
      background: rgba(255, 255, 255, 0.05);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      color: #f4f4f5;
    }
    .nv2m-title {
      font-size: 16px;
      font-weight: 700;
      letter-spacing: -0.015em;
      color: #fafafa;
      margin: 0;
    }
    .nv2m-subtitle {
      font-size: 12px;
      color: rgba(161, 161, 170, 0.92);
      margin: 2px 0 0;
    }
    .nv2m-close {
      min-width: 40px;
      min-height: 40px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.12));
      background: rgba(255, 255, 255, 0.04);
      color: #e4e4e7;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    .nv2m-close:hover {
      background: rgba(255, 255, 255, 0.1);
    }
    .nv2m-body {
      flex: 1 1 auto;
      overflow-y: auto;
      padding: 15px 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .nv2m-section-label {
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: rgba(161, 161, 170, 0.9);
      margin: 0 0 6px;
    }
    .nv2m-card {
      border-radius: 15px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.12));
      background: rgba(255, 255, 255, 0.03);
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .nv2m-source-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }
    .nv2m-btn {
      min-height: 42px;
      padding: 0 14px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.16));
      background: rgba(255, 255, 255, 0.06);
      color: #fafafa;
      font-size: 13px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease, opacity 0.15s ease;
    }
    .nv2m-btn:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.12);
      border-color: var(--nexus-line-strong, rgba(255, 255, 255, 0.28));
    }
    .nv2m-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .nv2m-btn-primary {
      background: rgba(255, 255, 255, 0.94);
      color: #09090b;
      border-color: transparent;
    }
    .nv2m-btn-primary:hover:not(:disabled) {
      background: #ffffff;
    }
    .nv2m-input {
      width: 100%;
      min-height: 42px;
      border-radius: 11px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.15));
      background: rgba(0, 0, 0, 0.36);
      color: #fafafa;
      padding: 0 12px;
      font-size: 13px;
      outline: none;
      box-sizing: border-box;
    }
    .nv2m-input:focus {
      border-color: var(--nexus-line-active, rgba(255, 255, 255, 0.36));
    }
    .nv2m-list {
      max-height: 185px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .nv2m-lib-item {
      width: 100%;
      min-height: 46px;
      padding: 8px 10px;
      border-radius: 11px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.1));
      background: rgba(255, 255, 255, 0.025);
      color: #f4f4f5;
      text-align: left;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      cursor: pointer;
    }
    .nv2m-lib-item[data-selected="true"] {
      border-color: var(--nexus-line-active, rgba(255, 255, 255, 0.38));
      background: rgba(255, 255, 255, 0.1);
    }
    .nv2m-lib-name {
      font-size: 13px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nv2m-lib-meta {
      font-size: 11px;
      color: rgba(161, 161, 170, 0.88);
      margin-top: 2px;
    }
    .nv2m-seg {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 6px;
    }
    .nv2m-seg-btn {
      min-height: 38px;
      border-radius: 10px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.12));
      background: rgba(255, 255, 255, 0.03);
      color: rgba(212, 212, 216, 0.88);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .nv2m-seg-btn[data-active="true"] {
      border-color: var(--nexus-line-active, rgba(255, 255, 255, 0.4));
      background: rgba(255, 255, 255, 0.14);
      color: #ffffff;
    }
    .nv2m-progress-track {
      width: 100%;
      height: 8px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.09);
      overflow: hidden;
    }
    .nv2m-progress-fill {
      height: 100%;
      border-radius: 999px;
      background: #ffffff;
      transition: width 0.2s ease;
    }
    .nv2m-err {
      border-radius: 12px;
      border: 1px solid rgba(248, 113, 113, 0.4);
      background: rgba(127, 29, 29, 0.25);
      color: #fecaca;
      padding: 10px 12px;
      font-size: 12.5px;
      line-height: 1.45;
    }
    .nv2m-result-audio {
      width: 100%;
      height: 40px;
      border-radius: 10px;
    }
    .nv2m-actions {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    @media (max-width: 480px) {
      .nv2m-seg {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      .nv2m-actions {
        grid-template-columns: 1fr;
      }
    }
  `;
  document.head.appendChild(style);
}

function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, '') || name;
}

function sanitizeOutputStem(raw: string): string {
  const cleaned = raw
    .replace(/\.mp3$/i, '')
    .replace(/[\r\n\t\0/\\:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'converted-audio';
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDuration(sec: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function openVideoToMp3Modal(
  deps: VideoToMp3Deps,
  initialEntry?: VideoToMp3Entry | null,
): void {
  if (typeof document === 'undefined') return;
  ensureStyles();

  const existingModal = document.getElementById('nexus-v2mp3-backdrop');
  if (existingModal) existingModal.remove();

  let selected: SelectedSource | null = initialEntry
    ? {
        kind: 'library',
        entry: {
          id: initialEntry.id,
          name: initialEntry.name,
          size: initialEntry.size,
          lastModified: initialEntry.lastModified,
          mimeType: initialEntry.mimeType,
          file: initialEntry.file,
          nativePath: initialEntry.nativePath,
          nativeUrl: initialEntry.nativeUrl,
          durationSec: initialEntry.durationSec,
        },
        folderLabel: initialEntry.folderPath,
        durationSec:
          initialEntry.durationSec || deps.getVideoDuration?.(initialEntry.id) || 0,
      }
    : null;

  let outputTitle = selected ? stripExtension(selected.entry.name) : '';
  let bitrate: BitrateOption = '192k';
  let audioTrack = 0;
  let probeData: ProbeResponse | null = null;
  let probing = false;
  let libFilter = '';
  let converting = false;
  let stageLabel = '';
  let progressPct = 0;
  let errorMsg = '';
  let savedToLibrary = false;
  let result: ConversionResult | null = null;
  let activeAbort: AbortController | null = null;
  let closed = false;

  const backdrop = document.createElement('div');
  backdrop.id = 'nexus-v2mp3-backdrop';
  backdrop.className = 'nv2m-backdrop';

  const panel = document.createElement('div');
  panel.className = 'nv2m-panel';
  backdrop.appendChild(panel);

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept =
    'video/*,.mkv,.mp4,.webm,.mov,.avi,.wmv,.flv,.ts,.m2ts,.m4v,.3gp';
  fileInput.style.display = 'none';
  panel.appendChild(fileInput);

  const clearResult = () => {
    if (result?.objectUrl) {
      URL.revokeObjectURL(result.objectUrl);
    }
    result = null;
    savedToLibrary = false;
  };

  const closeModal = () => {
    closed = true;
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
    clearResult();
    window.removeEventListener('keydown', onKeyDown);
    backdrop.remove();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      closeModal();
    }
  };
  window.addEventListener('keydown', onKeyDown);

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });

  const runQuickProbe = async (source: SelectedSource) => {
    probeData = null;
    audioTrack = 0;
    if (!deps.getVideoFile && !source.entry.file) return;
    probing = true;
    render();
    try {
      const p = await probeVideoHeaderQuick(source.entry, async (en) => {
        if (en.file) return en.file;
        return (await deps.getVideoFile?.(en as VideoToMp3Entry)) ?? null;
      });
      if (closed || selected?.entry.id !== source.entry.id) return;
      probeData = p;
      if (p?.durationSec && (!selected.durationSec || selected.durationSec <= 0)) {
        selected.durationSec = p.durationSec;
      }
    } catch {
      // quick probe is optional
    } finally {
      if (!closed) {
        probing = false;
        render();
      }
    }
  };

  const selectSource = (source: SelectedSource) => {
    clearResult();
    errorMsg = '';
    selected = source;
    outputTitle = stripExtension(source.entry.name);
    render();
    void runQuickProbe(source);
  };

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    selectSource({
      kind: 'device',
      entry: {
        id: `device:${file.name}:${file.size}:${file.lastModified}`,
        name: file.name,
        size: file.size,
        lastModified: file.lastModified,
        mimeType: file.type,
        file,
      },
      folderLabel: 'Selected from Device',
    });
  });

  const startConversion = async () => {
    if (!selected || converting) return;
    clearResult();
    errorMsg = '';
    converting = true;
    stageLabel = 'Checking audio converter...';
    progressPct = 4;
    activeAbort = new AbortController();
    const signal = activeAbort.signal;
    render();

    const cleanStem = sanitizeOutputStem(outputTitle || selected.entry.name);
    const bitrateKbps = Number.parseInt(bitrate, 10) || 192;

    const finalizeMp3Result = (mp3Blob: Blob, downloadName?: string) => {
      const baseName = downloadName || `${cleanStem}.mp3`;
      const finalName = baseName.toLowerCase().endsWith('.mp3')
        ? baseName
        : `${cleanStem}.mp3`;
      const mp3File = new File([mp3Blob], finalName, {
        type: 'audio/mpeg',
        lastModified: Date.now(),
      });
      const objectUrl = URL.createObjectURL(mp3Blob);
      result = {
        file: mp3File,
        objectUrl,
        bitrate,
        sizeBytes: mp3Blob.size,
      };
      progressPct = 100;
      stageLabel = 'MP3 ready!';
      deps.onToast?.(`Converted "${finalName}"`);
    };

    const resolveFullBlob = async (): Promise<File | Blob | null> => {
      let blob: File | Blob | null = selected?.entry.file ?? null;
      if (!blob && selected && deps.getVideoFile) {
        blob = await deps.getVideoFile(selected.entry as VideoToMp3Entry);
      }
      if (!blob && selected?.entry.nativeUrl) {
        stageLabel = 'Reading video stream...';
        progressPct = Math.max(progressPct, 12);
        renderProgressOnly();
        const streamRes = await fetch(resolveApiUrl(selected.entry.nativeUrl), { signal });
        if (!streamRes.ok) {
          throw new Error(`Could not fetch stream (${streamRes.status}).`);
        }
        blob = await streamRes.blob();
      }
      return blob;
    };

    const convertOfflineWasmMp3 = async () => {
      if (!selected) throw new Error('No video selected.');
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

      const bridge = (
        window as unknown as {
          __KURODECK_VIDEO_BRIDGE__?: {
            getFFmpeg?: () => Promise<any>;
            workerFs?: any;
            getFile?: (entry: VideoEntryLike) => Promise<File | Blob | null>;
            getVideoWorkerSource?: typeof getVideoWorkerSource;
          };
        }
      ).__KURODECK_VIDEO_BRIDGE__;

      if (!bridge?.getFFmpeg || !bridge?.workerFs) {
        throw new Error('Offline audio encoder is still initializing. Please try again in a moment.');
      }

      stageLabel = 'Preparing on-device offline MP3 encoder...';
      progressPct = 14;
      renderProgressOnly();

      const workerSourceResolver = bridge.getVideoWorkerSource || getVideoWorkerSource;
      let workerSource: unknown = await workerSourceResolver(selected.entry, async (en) => {
        if (en.file) return en.file;
        if (deps.getVideoFile) {
          const f = await deps.getVideoFile(en as VideoToMp3Entry);
          if (f) return f;
        }
        return (await bridge.getFile?.(en)) ?? null;
      });

      if (!workerSource) {
        const fallbackBlob = await resolveFullBlob();
        if (fallbackBlob && fallbackBlob.size > 0) {
          workerSource = fallbackBlob;
        }
      }

      if (!workerSource) {
        throw new Error(
          'Could not read this video file from storage. Try choosing it with "Choose Video File".',
        );
      }

      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      stageLabel = 'Loading offline audio decoder...';
      progressPct = 22;
      renderProgressOnly();

      const ffmpeg = await bridge.getFFmpeg();
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

      const mountDir = `/v2m_${Date.now()}`;
      const rawExt = (selected.entry.name.split('.').pop() || 'mkv').replace(/[^a-z0-9]/gi, '') || 'mkv';
      const inName = `input.${rawExt}`;
      const inputPath = `${mountDir}/${inName}`;
      const outPath = `/v2m_out_${Date.now()}.mp3`;
      const safeTrackIdx = probeData?.audioStreams?.length
        ? Math.min(Math.max(0, audioTrack), probeData.audioStreams.length - 1)
        : Math.max(0, audioTrack);

      const onProgress = (evt: { progress?: number }) => {
        if (closed || signal.aborted) return;
        const raw = Number(evt?.progress);
        if (!Number.isFinite(raw) || raw < 0) return;
        const frac = Math.min(1, Math.max(0, raw));
        const pct = Math.min(95, 28 + Math.round(frac * 67));
        if (pct > progressPct) {
          progressPct = pct;
          stageLabel = `Converting offline ${bitrateKbps} kbps MP3 (${Math.round(frac * 100)}%)...`;
          renderProgressOnly();
        }
      };

      stageLabel = `Converting offline ${bitrateKbps} kbps MP3...`;
      progressPct = 28;
      renderProgressOnly();

      try {
        try {
          ffmpeg.on?.('progress', onProgress);
        } catch {
          // ignore if listener API differs
        }

        await ffmpeg.createDir(mountDir).catch(() => {});
        await ffmpeg.mount(
          bridge.workerFs,
          { blobs: [{ name: inName, data: workerSource }] },
          mountDir,
        );

        const attempts: string[][] = [
          [
            '-hide_banner',
            '-loglevel',
            'error',
            '-y',
            '-probesize',
            '15000000',
            '-analyzeduration',
            '5000000',
            '-i',
            inputPath,
            '-map',
            `0:a:${safeTrackIdx}?`,
            '-vn',
            '-sn',
            '-dn',
            '-ac',
            '2',
            '-ar',
            '44100',
            '-c:a',
            'libmp3lame',
            '-b:a',
            bitrate,
            outPath,
          ],
          [
            '-hide_banner',
            '-loglevel',
            'error',
            '-y',
            '-probesize',
            '25000000',
            '-analyzeduration',
            '8000000',
            '-i',
            inputPath,
            '-map',
            '0:a?',
            '-vn',
            '-sn',
            '-dn',
            '-ac',
            '2',
            '-ar',
            '44100',
            '-c:a',
            'libmp3lame',
            '-b:a',
            bitrate,
            outPath,
          ],
          [
            '-hide_banner',
            '-loglevel',
            'error',
            '-y',
            '-i',
            inputPath,
            '-map',
            '0:a?',
            '-vn',
            '-sn',
            '-dn',
            '-ac',
            '2',
            '-c:a',
            'libmp3lame',
            '-q:a',
            '2',
            outPath,
          ],
        ];

        let mp3Bytes: Uint8Array | null = null;
        for (const args of attempts) {
          if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
          try {
            await ffmpeg.deleteFile(outPath).catch(() => {});
            const code = await ffmpeg.exec(args, undefined, { signal });
            if (code === 0) {
              const read = await ffmpeg.readFile(outPath);
              if (read instanceof Uint8Array && read.byteLength > 256) {
                mp3Bytes = read;
                break;
              }
            }
          } catch (execErr) {
            if (signal.aborted || (execErr as Error)?.name === 'AbortError') {
              throw new DOMException('Cancelled', 'AbortError');
            }
          }
        }

        if (!mp3Bytes || mp3Bytes.byteLength === 0) {
          throw new Error('This video has no decodable audio track to convert to MP3.');
        }

        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        const copy = new Uint8Array(mp3Bytes.byteLength);
        copy.set(mp3Bytes);
        finalizeMp3Result(new Blob([copy.buffer], { type: 'audio/mpeg' }), `${cleanStem}.mp3`);
      } finally {
        try {
          ffmpeg.off?.('progress', onProgress);
        } catch {
          // ignore
        }
        await ffmpeg.deleteFile(outPath).catch(() => {});
        await ffmpeg.unmount(mountDir).catch(() => {});
        await ffmpeg.deleteDir(mountDir).catch(() => {});
      }
    };

    try {
      const avoidRemote = shouldAvoidRemoteVideoUpload();
      const entrySize = selected.entry.size || 0;
      const canTryServer =
        !avoidRemote &&
        (entrySize === 0 || entrySize <= SERVER_MAX_FILE_BYTES) &&
        (await checkServerVideoAvailable());

      let convertedOnServer = false;
      if (canTryServer) {
        try {
          if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
          stageLabel = 'Reading video file...';
          progressPct = 8;
          render();

          const blob = await resolveFullBlob();
          if (blob && blob.size > 0 && blob.size <= SERVER_MAX_FILE_BYTES) {
            const uploadEntry: VideoEntryLike = {
              ...selected.entry,
              size: blob.size,
            };

            const { sessionId, probe } = await uploadToServerSession(
              uploadEntry,
              blob,
              signal,
              (p) => {
                if (closed || signal.aborted) return;
                stageLabel =
                  p.stage === 'probing'
                    ? 'Inspecting audio tracks...'
                    : 'Preparing video audio...';
                progressPct = Math.min(58, Math.max(10, p.progress));
                renderProgressOnly();
              },
            );

            if (closed || signal.aborted) return;
            probeData = probe;

            if (!probe.audioStreams || probe.audioStreams.length === 0) {
              throw new Error('This video has no audio track to convert to MP3.');
            }

            const safeTrackIdx = Math.min(
              Math.max(0, audioTrack),
              probe.audioStreams.length - 1,
            );
            const query = new URLSearchParams({
              bitrate,
              audioTrack: String(safeTrackIdx),
              title: cleanStem,
            });

            stageLabel = `Encoding ${bitrate.replace('k', ' kbps')} MP3...`;
            progressPct = 62;
            renderProgressOnly();

            let downloadUrl = '';
            let downloadName = `${cleanStem}.mp3`;

            while (true) {
              if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
              const prepRes = await fetch(
                resolveApiUrl(
                  `/api/video/session/${encodeURIComponent(sessionId)}/to-mp3?${query.toString()}`,
                ),
                { method: 'POST', signal },
              );
              const payload = (await prepRes.json()) as {
                status?: 'running' | 'ready' | 'error';
                progress?: number;
                url?: string;
                downloadName?: string;
                error?: string;
              };
              if (!prepRes.ok) {
                throw new Error(payload.error || `MP3 conversion failed (${prepRes.status}).`);
              }
              if (payload.status === 'error') {
                throw new Error(payload.error || 'FFmpeg could not convert this audio track.');
              }
              if (payload.status === 'ready' && payload.url) {
                downloadUrl = payload.url;
                if (payload.downloadName) downloadName = payload.downloadName;
                break;
              }
              const encPct = Math.min(95, 62 + Math.round((payload.progress || 0) * 0.33));
              progressPct = encPct;
              stageLabel = `Encoding ${bitrate.replace('k', ' kbps')} MP3 (${payload.progress || 0}%)...`;
              renderProgressOnly();
              await new Promise((r) => setTimeout(r, 200));
            }

            if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
            stageLabel = 'Finalizing MP3 file...';
            progressPct = 97;
            renderProgressOnly();

            const mp3Res = await fetch(resolveApiUrl(downloadUrl), { signal });
            if (!mp3Res.ok) {
              throw new Error(`Could not fetch converted MP3 (${mp3Res.status}).`);
            }
            const mp3Blob = await mp3Res.blob();
            if (mp3Blob.size <= 0) {
              throw new Error('Converted MP3 file is empty.');
            }
            finalizeMp3Result(mp3Blob, downloadName);
            convertedOnServer = true;
          }
        } catch (srvErr) {
          if (signal.aborted || (srvErr as Error)?.name === 'AbortError') {
            throw srvErr;
          }
          if (srvErr instanceof Error && srvErr.message.includes('no audio track')) {
            throw srvErr;
          }
          // Fall back seamlessly to 100% offline on-device WASM MP3 extraction
          convertedOnServer = false;
        }
      }

      if (!convertedOnServer) {
        await convertOfflineWasmMp3();
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        errorMsg = '';
      } else {
        errorMsg = err instanceof Error ? err.message : 'Video to MP3 conversion failed.';
      }
    } finally {
      converting = false;
      activeAbort = null;
      if (!closed) render();
    }
  };

  const renderProgressOnly = () => {
    const labelEl = panel.querySelector('[data-nv2m-stage]') as HTMLElement | null;
    const pctEl = panel.querySelector('[data-nv2m-pct]') as HTMLElement | null;
    const fillEl = panel.querySelector('[data-nv2m-fill]') as HTMLElement | null;
    if (labelEl && pctEl && fillEl) {
      labelEl.textContent = stageLabel;
      pctEl.textContent = `${progressPct}%`;
      fillEl.style.width = `${progressPct}%`;
    } else {
      render();
    }
  };

  const saveResultToSongs = () => {
    if (!result || !deps.saveToSongsFolder || savedToLibrary) return;
    try {
      const dt = new DataTransfer();
      dt.items.add(result.file);
      deps.saveToSongsFolder('Converted MP3', dt.files);
      savedToLibrary = true;
      deps.onAfterSaveSong?.();
      deps.onToast?.(`Added "${result.file.name}" to Songs Library`);
      render();
    } catch (err) {
      errorMsg =
        err instanceof Error ? err.message : 'Could not save MP3 into Songs library.';
      render();
    }
  };

  const downloadResultMp3 = () => {
    if (!result) return;
    const a = document.createElement('a');
    a.href = result.objectUrl;
    a.download = result.file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    deps.onToast?.(`Downloading "${result.file.name}"`);
  };

  const render = () => {
    while (panel.children.length > 1) {
      panel.lastChild?.remove();
    }

    // Header
    const head = document.createElement('div');
    head.className = 'nv2m-head';

    const headLeft = document.createElement('div');
    headLeft.className = 'nv2m-head-left';

    const iconWrap = document.createElement('div');
    iconWrap.className = 'nv2m-head-icon';
    iconWrap.innerHTML = `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;
    headLeft.appendChild(iconWrap);

    const titles = document.createElement('div');
    const h2 = document.createElement('h2');
    h2.className = 'nv2m-title';
    h2.textContent = 'Video to MP3';
    const sub = document.createElement('p');
    sub.className = 'nv2m-subtitle';
    sub.textContent = 'Works offline on-device & online · Save to Songs or download';
    titles.appendChild(h2);
    titles.appendChild(sub);
    headLeft.appendChild(titles);
    head.appendChild(headLeft);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'nv2m-close';
    closeBtn.setAttribute('aria-label', 'Close Video to MP3');
    closeBtn.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
    closeBtn.addEventListener('click', closeModal);
    head.appendChild(closeBtn);
    panel.appendChild(head);

    // Body
    const body = document.createElement('div');
    body.className = 'nv2m-body';

    // 1. Source Video Card
    const srcCard = document.createElement('div');
    srcCard.className = 'nv2m-card';

    const srcTop = document.createElement('div');
    srcTop.className = 'nv2m-source-top';

    const srcHeading = document.createElement('div');
    const lbl1 = document.createElement('div');
    lbl1.className = 'nv2m-section-label';
    lbl1.style.marginBottom = '2px';
    lbl1.textContent = '1. Source Video';
    srcHeading.appendChild(lbl1);

    const pickedMeta = document.createElement('div');
    pickedMeta.style.fontSize = '12.5px';
    pickedMeta.style.color = selected ? '#fafafa' : 'rgba(161, 161, 170, 0.9)';
    pickedMeta.textContent = selected
      ? `${selected.entry.name} (${formatBytes(selected.entry.size)}${
          selected.durationSec ? ` · ${formatDuration(selected.durationSec)}` : ''
        })`
      : 'Pick a saved video below or choose one from your device';
    srcHeading.appendChild(pickedMeta);
    srcTop.appendChild(srcHeading);

    const pickDeviceBtn = document.createElement('button');
    pickDeviceBtn.type = 'button';
    pickDeviceBtn.className = 'nv2m-btn';
    pickDeviceBtn.disabled = converting;
    pickDeviceBtn.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg><span>Choose Video File</span>`;
    pickDeviceBtn.addEventListener('click', () => fileInput.click());
    srcTop.appendChild(pickDeviceBtn);
    srcCard.appendChild(srcTop);

    const libVideos = deps.getVideoEntries();
    if (libVideos.length > 0 && !converting && !result) {
      const filterInput = document.createElement('input');
      filterInput.type = 'text';
      filterInput.className = 'nv2m-input';
      filterInput.placeholder = `Search saved videos (${libVideos.length})...`;
      filterInput.value = libFilter;
      filterInput.addEventListener('input', () => {
        libFilter = filterInput.value;
        renderLibList();
      });
      srcCard.appendChild(filterInput);

      const listEl = document.createElement('div');
      listEl.className = 'nv2m-list';
      srcCard.appendChild(listEl);

      const renderLibList = () => {
        listEl.innerHTML = '';
        const q = libFilter.trim().toLowerCase();
        const filtered = q
          ? libVideos.filter(
              (v) =>
                v.name.toLowerCase().includes(q) ||
                (v.folderPath || '').toLowerCase().includes(q),
            )
          : libVideos;

        if (filtered.length === 0) {
          const empty = document.createElement('div');
          empty.style.fontSize = '12px';
          empty.style.color = 'rgba(161, 161, 170, 0.85)';
          empty.style.padding = '8px 4px';
          empty.textContent = 'No matching saved videos.';
          listEl.appendChild(empty);
          return;
        }

        for (const v of filtered) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'nv2m-lib-item';
          const isSel = selected?.kind === 'library' && selected.entry.id === v.id;
          btn.setAttribute('data-selected', String(isSel));

          const left = document.createElement('div');
          left.style.minWidth = '0';
          left.style.flex = '1';

          const nm = document.createElement('div');
          nm.className = 'nv2m-lib-name';
          nm.textContent = stripExtension(v.name);

          const dur = v.durationSec || deps.getVideoDuration?.(v.id) || 0;
          const ext = (v.extension || v.name.split('.').pop() || 'VIDEO').toUpperCase();
          const mt = document.createElement('div');
          mt.className = 'nv2m-lib-meta';
          mt.textContent = [ext, dur ? formatDuration(dur) : '', formatBytes(v.size)]
            .filter(Boolean)
            .join(' · ');

          left.appendChild(nm);
          left.appendChild(mt);
          btn.appendChild(left);

          const badge = document.createElement('span');
          badge.style.fontSize = '11px';
          badge.style.fontWeight = '600';
          badge.style.color = isSel ? '#ffffff' : 'rgba(161, 161, 170, 0.88)';
          badge.textContent = isSel ? 'Selected' : 'Select';
          btn.appendChild(badge);

          btn.addEventListener('click', () => {
            selectSource({
              kind: 'library',
              entry: {
                id: v.id,
                name: v.name,
                size: v.size,
                lastModified: v.lastModified,
                mimeType: v.mimeType,
                file: v.file,
                nativePath: v.nativePath,
                nativeUrl: v.nativeUrl,
                durationSec: dur,
              },
              folderLabel: v.folderPath,
              durationSec: dur,
            });
          });
          listEl.appendChild(btn);
        }
      };

      renderLibList();
    }

    body.appendChild(srcCard);

    // 2. Output Options Card
    if (selected && !result) {
      const optCard = document.createElement('div');
      optCard.className = 'nv2m-card';

      const optLbl = document.createElement('div');
      optLbl.className = 'nv2m-section-label';
      optLbl.textContent = '2. MP3 Settings';
      optCard.appendChild(optLbl);

      const titleInput = document.createElement('input');
      titleInput.type = 'text';
      titleInput.className = 'nv2m-input';
      titleInput.placeholder = 'MP3 file title...';
      titleInput.disabled = converting;
      titleInput.value = outputTitle;
      titleInput.addEventListener('input', () => {
        outputTitle = titleInput.value;
      });
      optCard.appendChild(titleInput);

      const brLabel = document.createElement('div');
      brLabel.style.fontSize = '12px';
      brLabel.style.color = 'rgba(212, 212, 216, 0.88)';
      brLabel.textContent = 'Audio Quality (MP3 Bitrate)';
      optCard.appendChild(brLabel);

      const seg = document.createElement('div');
      seg.className = 'nv2m-seg';
      const rates: Array<{ id: BitrateOption; label: string }> = [
        { id: '128k', label: '128 kbps' },
        { id: '192k', label: '192 kbps' },
        { id: '256k', label: '256 kbps' },
        { id: '320k', label: '320 kbps' },
      ];
      for (const r of rates) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'nv2m-seg-btn';
        b.disabled = converting;
        b.setAttribute('data-active', String(bitrate === r.id));
        b.textContent = r.label;
        b.addEventListener('click', () => {
          bitrate = r.id;
          render();
        });
        seg.appendChild(b);
      }
      optCard.appendChild(seg);

      if (probing) {
        const pr = document.createElement('div');
        pr.style.fontSize = '11.5px';
        pr.style.color = 'rgba(161, 161, 170, 0.85)';
        pr.textContent = 'Inspecting video audio tracks...';
        optCard.appendChild(pr);
      } else if (probeData && probeData.audioStreams.length === 0) {
        const warn = document.createElement('div');
        warn.className = 'nv2m-err';
        warn.textContent = 'No audio track detected in this video file.';
        optCard.appendChild(warn);
      } else if (probeData && probeData.audioStreams.length > 1) {
        const trackLbl = document.createElement('div');
        trackLbl.style.fontSize = '12px';
        trackLbl.style.color = 'rgba(212, 212, 216, 0.88)';
        trackLbl.textContent = 'Audio Track';
        optCard.appendChild(trackLbl);

        const sel = document.createElement('select');
        sel.className = 'nv2m-input';
        sel.disabled = converting;
        probeData.audioStreams.forEach((st, idx) => {
          const opt = document.createElement('option');
          opt.value = String(idx);
          const lang = st.language && st.language !== 'und' ? st.language.toUpperCase() : '';
          const parts = [
            `Track ${idx + 1}`,
            lang,
            st.title,
            st.codec.toUpperCase(),
            `${st.channels}ch`,
          ].filter(Boolean);
          opt.textContent = parts.join(' · ');
          if (idx === audioTrack) opt.selected = true;
          sel.appendChild(opt);
        });
        sel.addEventListener('change', () => {
          audioTrack = Number(sel.value) || 0;
        });
        optCard.appendChild(sel);
      }

      body.appendChild(optCard);
    }

    // Error banner
    if (errorMsg) {
      const errBox = document.createElement('div');
      errBox.className = 'nv2m-err';
      errBox.textContent = errorMsg;
      body.appendChild(errBox);
    }

    // Conversion Progress or Convert Button
    if (converting) {
      const progCard = document.createElement('div');
      progCard.className = 'nv2m-card';

      const topRow = document.createElement('div');
      topRow.style.display = 'flex';
      topRow.style.justifyContent = 'space-between';
      topRow.style.fontSize = '12.5px';

      const stEl = document.createElement('span');
      stEl.setAttribute('data-nv2m-stage', '1');
      stEl.textContent = stageLabel;
      const pctEl = document.createElement('span');
      pctEl.setAttribute('data-nv2m-pct', '1');
      pctEl.style.fontFamily = 'ui-monospace, monospace';
      pctEl.textContent = `${progressPct}%`;
      topRow.appendChild(stEl);
      topRow.appendChild(pctEl);
      progCard.appendChild(topRow);

      const track = document.createElement('div');
      track.className = 'nv2m-progress-track';
      const fill = document.createElement('div');
      fill.className = 'nv2m-progress-fill';
      fill.setAttribute('data-nv2m-fill', '1');
      fill.style.width = `${progressPct}%`;
      track.appendChild(fill);
      progCard.appendChild(track);

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'nv2m-btn';
      cancelBtn.textContent = 'Cancel Conversion';
      cancelBtn.addEventListener('click', () => {
        activeAbort?.abort();
      });
      progCard.appendChild(cancelBtn);
      body.appendChild(progCard);
    } else if (result) {
      const resCard = document.createElement('div');
      resCard.className = 'nv2m-card';

      const resLbl = document.createElement('div');
      resLbl.className = 'nv2m-section-label';
      resLbl.textContent = 'MP3 Ready';
      resCard.appendChild(resLbl);

      const info = document.createElement('div');
      info.style.fontSize = '13px';
      info.style.fontWeight = '600';
      info.textContent = `${result.file.name} · ${formatBytes(result.sizeBytes)} · ${result.bitrate.replace('k', ' kbps')}`;
      resCard.appendChild(info);

      const audio = document.createElement('audio');
      audio.className = 'nv2m-result-audio';
      audio.controls = true;
      audio.src = result.objectUrl;
      resCard.appendChild(audio);

      const actRow = document.createElement('div');
      actRow.className = 'nv2m-actions';

      if (deps.saveToSongsFolder) {
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'nv2m-btn nv2m-btn-primary';
        saveBtn.disabled = savedToLibrary;
        saveBtn.textContent = savedToLibrary
          ? 'Saved in Songs Library'
          : 'Save to Songs Library';
        saveBtn.addEventListener('click', saveResultToSongs);
        actRow.appendChild(saveBtn);
      }

      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = deps.saveToSongsFolder
        ? 'nv2m-btn'
        : 'nv2m-btn nv2m-btn-primary';
      dlBtn.textContent = 'Download .MP3';
      dlBtn.addEventListener('click', downloadResultMp3);
      actRow.appendChild(dlBtn);

      resCard.appendChild(actRow);

      const againBtn = document.createElement('button');
      againBtn.type = 'button';
      againBtn.className = 'nv2m-btn';
      againBtn.textContent = 'Convert Another Video';
      againBtn.addEventListener('click', () => {
        clearResult();
        errorMsg = '';
        render();
      });
      resCard.appendChild(againBtn);

      body.appendChild(resCard);
    } else {
      const noAudioDetected = Boolean(probeData && probeData.audioStreams.length === 0);
      const goBtn = document.createElement('button');
      goBtn.type = 'button';
      goBtn.className = 'nv2m-btn nv2m-btn-primary';
      goBtn.disabled = !selected || noAudioDetected;
      goBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg><span>Convert to MP3</span>`;
      goBtn.addEventListener('click', () => void startConversion());
      body.appendChild(goBtn);
    }

    panel.appendChild(body);
  };

  document.body.appendChild(backdrop);
  render();
  if (selected) {
    void runQuickProbe(selected);
  }
}
