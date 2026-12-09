import { execFile, spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import type { Request, Response } from 'express';

const CACHE_ROOT = '/tmp/kurodeck-video-cache';
const SESSION_TTL_MS = 3 * 60 * 60 * 1000;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

export interface VideoAudioStream {
  streamIndex: number;
  audioIndex: number;
  codec: string;
  channels: number;
  channelLayout: string;
  language: string;
  title: string;
}

export interface VideoSubtitleStream {
  streamIndex: number;
  subIndex: number;
  codec: string;
  language: string;
  title: string;
  isText: boolean;
}

export interface VideoProbeResult {
  durationSec: number;
  width: number;
  height: number;
  videoCodec: string;
  videoProfile: string;
  pixFmt: string;
  audioStreams: VideoAudioStream[];
  subtitleStreams: VideoSubtitleStream[];
}

interface SessionMeta {
  id: string;
  fingerprint: string;
  fileName: string;
  ext: string;
  expectedSize: number;
  uploadedBytes: number;
  completed: boolean;
  createdAt: number;
  lastAccessAt: number;
  probe?: VideoProbeResult;
  remuxJobs: Record<
    string,
    {
      status: 'running' | 'ready' | 'error';
      progress: number;
      outFile: string;
      error?: string;
    }
  >;
  mp3Jobs: Record<
    string,
    {
      status: 'running' | 'ready' | 'error';
      progress: number;
      outFile: string;
      downloadName: string;
      sizeBytes?: number;
      error?: string;
    }
  >;
}

const sessions = new Map<string, SessionMeta>();
const fingerprintIndex = new Map<string, string>();
const inFlightSegments = new Map<string, Promise<Buffer>>();

const TEXT_SUB_CODECS = new Set([
  'subrip',
  'srt',
  'ass',
  'ssa',
  'webvtt',
  'mov_text',
  'text',
]);

async function ensureCacheRoot() {
  await fsp.mkdir(CACHE_ROOT, { recursive: true });
}

function safeExt(fileName: string): string {
  const raw = path.extname(fileName).replace(/^\./, '').toLowerCase();
  const cleaned = raw.replace(/[^a-z0-9]/g, '');
  return cleaned || 'mkv';
}

function sessionDir(id: string): string {
  if (!SAFE_ID_RE.test(id)) {
    throw new Error('Invalid session id');
  }
  return path.join(CACHE_ROOT, id);
}

function inputFilePath(meta: SessionMeta): string {
  return path.join(sessionDir(meta.id), `input.${meta.ext}`);
}

async function cleanupExpiredSessions() {
  const now = Date.now();
  for (const [id, meta] of sessions.entries()) {
    if (now - meta.lastAccessAt > SESSION_TTL_MS) {
      sessions.delete(id);
      if (fingerprintIndex.get(meta.fingerprint) === id) {
        fingerprintIndex.delete(meta.fingerprint);
      }
      await fsp.rm(sessionDir(id), { recursive: true, force: true }).catch(() => {});
    }
  }
}

setInterval(() => {
  void cleanupExpiredSessions();
}, 15 * 60 * 1000).unref();

function runExecFile(cmd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(stderr?.trim() || err.message));
      } else {
        resolve({ stdout, stderr });
      }
    });
  });
}

async function probeMediaFile(filePath: string): Promise<VideoProbeResult> {
  const { stdout } = await runExecFile('ffprobe', [
    '-v',
    'quiet',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    filePath,
  ]);
  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      index: number;
      codec_type?: string;
      codec_name?: string;
      profile?: string;
      pix_fmt?: string;
      width?: number;
      height?: number;
      channels?: number;
      channel_layout?: string;
      duration?: string;
      tags?: Record<string, string>;
    }>;
  };

  const streams = parsed.streams || [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const durationRaw =
    Number(parsed.format?.duration) || Number(videoStream?.duration) || 0;

  const audioStreams: VideoAudioStream[] = [];
  const subtitleStreams: VideoSubtitleStream[] = [];
  let audioIdx = 0;
  let subIdx = 0;

  for (const s of streams) {
    const tags = s.tags || {};
    const lang = tags.language || tags.LANGUAGE || 'und';
    const title = tags.title || tags.TITLE || '';
    if (s.codec_type === 'audio') {
      audioStreams.push({
        streamIndex: s.index,
        audioIndex: audioIdx++,
        codec: (s.codec_name || 'unknown').toLowerCase(),
        channels: Number(s.channels) || 2,
        channelLayout: s.channel_layout || '',
        language: lang,
        title,
      });
    } else if (s.codec_type === 'subtitle') {
      const codec = (s.codec_name || 'unknown').toLowerCase();
      subtitleStreams.push({
        streamIndex: s.index,
        subIndex: subIdx++,
        codec,
        language: lang,
        title,
        isText: TEXT_SUB_CODECS.has(codec),
      });
    }
  }

  return {
    durationSec: Number.isFinite(durationRaw) ? durationRaw : 0,
    width: Number(videoStream?.width) || 0,
    height: Number(videoStream?.height) || 0,
    videoCodec: (videoStream?.codec_name || '').toLowerCase(),
    videoProfile: videoStream?.profile || '',
    pixFmt: (videoStream?.pix_fmt || '').toLowerCase(),
    audioStreams,
    subtitleStreams,
  };
}

function getSession(id: string): SessionMeta | null {
  if (!SAFE_ID_RE.test(id)) return null;
  const meta = sessions.get(id) || null;
  if (meta) meta.lastAccessAt = Date.now();
  return meta;
}

export async function handleProbeHeader(req: Request, res: Response) {
  const tmpFile = path.join(CACHE_ROOT, `hdr_${crypto.randomBytes(8).toString('hex')}.bin`);
  try {
    await ensureCacheRoot();
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from([]);
    if (buf.length < 64) {
      res.status(400).json({ error: 'Header sample too small.' });
      return;
    }
    await fsp.writeFile(tmpFile, buf);
    const probe = await probeMediaFile(tmpFile);
    res.json({ probe });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Header probe failed.',
    });
  } finally {
    await fsp.rm(tmpFile, { force: true }).catch(() => {});
  }
}

export async function handleCreateSession(req: Request, res: Response) {
  try {
    await ensureCacheRoot();
    const body = req.body as {
      fingerprint?: string;
      fileName?: string;
      size?: number;
    };
    const fileName = String(body?.fileName || 'video.mkv').slice(0, 260);
    const size = Number(body?.size || 0);
    const fingerprint = String(body?.fingerprint || `${fileName}:${size}`);

    if (!Number.isFinite(size) || size <= 0) {
      res.status(400).json({ error: 'Valid file size is required.' });
      return;
    }

    const existingId = fingerprintIndex.get(fingerprint);
    if (existingId) {
      const existing = sessions.get(existingId);
      if (existing && existing.completed && existing.expectedSize === size) {
        const filePath = inputFilePath(existing);
        try {
          const st = await fsp.stat(filePath);
          if (st.size === size) {
            existing.lastAccessAt = Date.now();
            res.json({
              sessionId: existing.id,
              alreadyUploaded: true,
              probe: existing.probe || null,
            });
            return;
          }
        } catch {
          // stale entry; recreate below
        }
      }
    }

    const id = crypto.randomBytes(12).toString('hex');
    const ext = safeExt(fileName);
    const dir = sessionDir(id);
    await fsp.mkdir(dir, { recursive: true });
    const filePath = path.join(dir, `input.${ext}`);
    const fh = await fsp.open(filePath, 'w');
    await fh.close();

    const meta: SessionMeta = {
      id,
      fingerprint,
      fileName,
      ext,
      expectedSize: size,
      uploadedBytes: 0,
      completed: false,
      createdAt: Date.now(),
      lastAccessAt: Date.now(),
      remuxJobs: {},
      mp3Jobs: {},
    };
    sessions.set(id, meta);
    fingerprintIndex.set(fingerprint, id);

    res.json({ sessionId: id, alreadyUploaded: false, probe: null });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Could not create video session.',
    });
  }
}

export async function handleUploadChunk(req: Request, res: Response) {
  try {
    const id = String(req.params.id || '');
    const meta = getSession(id);
    if (!meta) {
      res.status(404).json({ error: 'Video session not found.' });
      return;
    }
    const offset = Number(req.query.offset ?? 0);
    if (!Number.isFinite(offset) || offset < 0) {
      res.status(400).json({ error: 'Invalid chunk offset.' });
      return;
    }
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from([]);
    if (buf.length === 0) {
      res.status(400).json({ error: 'Empty chunk payload.' });
      return;
    }

    const filePath = inputFilePath(meta);
    const fh = await fsp.open(filePath, 'r+');
    try {
      await fh.write(buf, 0, buf.length, offset);
    } finally {
      await fh.close();
    }
    meta.uploadedBytes = Math.max(meta.uploadedBytes, offset + buf.length);
    res.json({ ok: true, uploadedBytes: meta.uploadedBytes });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Chunk write failed.',
    });
  }
}

export async function handleCompleteSession(req: Request, res: Response) {
  try {
    const id = String(req.params.id || '');
    const meta = getSession(id);
    if (!meta) {
      res.status(404).json({ error: 'Video session not found.' });
      return;
    }
    const filePath = inputFilePath(meta);
    const st = await fsp.stat(filePath);
    if (st.size === 0) {
      res.status(400).json({ error: 'Uploaded video file is empty.' });
      return;
    }
    meta.completed = true;
    meta.probe = await probeMediaFile(filePath);
    res.json({ ok: true, probe: meta.probe });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Video probe failed.',
    });
  }
}

export async function handleProbeSession(req: Request, res: Response) {
  try {
    const id = String(req.params.id || '');
    const meta = getSession(id);
    if (!meta) {
      res.status(404).json({ error: 'Video session not found.' });
      return;
    }
    if (!meta.probe) {
      meta.probe = await probeMediaFile(inputFilePath(meta));
    }
    res.json({ probe: meta.probe });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Probe failed.',
    });
  }
}

export async function handleExtractSubtitle(req: Request, res: Response) {
  try {
    const id = String(req.params.id || '');
    const meta = getSession(id);
    if (!meta) {
      res.status(404).json({ error: 'Video session not found.' });
      return;
    }
    const streamIndex = Number(req.params.streamIndex);
    if (!Number.isInteger(streamIndex) || streamIndex < 0) {
      res.status(400).json({ error: 'Invalid subtitle stream index.' });
      return;
    }
    const format = req.query.format === 'ass' ? 'ass' : 'srt';
    const cacheFile = path.join(sessionDir(id), `sub_${streamIndex}.${format}`);
    try {
      const cached = await fsp.readFile(cacheFile, 'utf8');
      res.type('text/plain; charset=utf-8').send(cached);
      return;
    } catch {
      // extract below
    }

    const { stdout } = await runExecFile('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-i',
      inputFilePath(meta),
      '-map',
      `0:${streamIndex}`,
      '-f',
      format,
      'pipe:1',
    ]);
    await fsp.writeFile(cacheFile, stdout, 'utf8');
    res.type('text/plain; charset=utf-8').send(stdout);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Subtitle extraction failed.',
    });
  }
}

function parseClockToSec(raw: string): number {
  const parts = raw.trim().split(':');
  if (parts.length !== 3) return 0;
  return (Number(parts[0]) || 0) * 3600 + (Number(parts[1]) || 0) * 60 + (Number(parts[2]) || 0);
}

export async function handlePrepareRemux(req: Request, res: Response) {
  try {
    const id = String(req.params.id || '');
    const meta = getSession(id);
    if (!meta) {
      res.status(404).json({ error: 'Video session not found.' });
      return;
    }
    if (!meta.probe) {
      meta.probe = await probeMediaFile(inputFilePath(meta));
    }

    const audioTrack = Math.max(0, Math.floor(Number(req.query.audioTrack ?? 0) || 0));
    const hevc = req.query.hevc !== '0';
    const jobKey = `${hevc ? 'hevc' : 'h264'}_a${audioTrack}`;
    const existing = meta.remuxJobs[jobKey];
    if (existing) {
      res.json({
        status: existing.status,
        progress: existing.progress,
        error: existing.error,
        url: existing.status === 'ready' ? `/api/video/session/${id}/remux.mp4?key=${jobKey}` : undefined,
      });
      return;
    }

    const outFile = path.join(sessionDir(id), `remux_${jobKey}.mp4`);
    const job = {
      status: 'running' as 'running' | 'ready' | 'error',
      progress: 1,
      outFile,
      error: undefined as string | undefined,
    };
    meta.remuxJobs[jobKey] = job;

    const probe = meta.probe;
    const canCopyVideo =
      hevc && ['h264', 'hevc', 'vp9', 'av1'].includes(probe.videoCodec);
    const hasAudio = probe.audioStreams.length > 0;
    const audioInfo = probe.audioStreams[audioTrack] || probe.audioStreams[0];
    const canCopyAudio =
      hasAudio &&
      audioInfo &&
      ['aac', 'mp3'].includes(audioInfo.codec) &&
      audioInfo.channels <= 2;

    const args = ['-y', '-v', 'info', '-threads', '0', '-fflags', '+genpts', '-i', inputFilePath(meta), '-map', '0:v:0'];
    if (hasAudio) {
      args.push('-map', `0:a:${audioInfo ? audioInfo.audioIndex : 0}?`);
    } else {
      args.push('-an');
    }

    if (canCopyVideo) {
      args.push('-c:v', 'copy');
      if (probe.videoCodec === 'hevc') {
        args.push('-tag:v', 'hvc1');
      }
    } else {
      args.push(
        '-vf',
        'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-tune',
        'zerolatency',
        '-crf',
        '21',
        '-pix_fmt',
        'yuv420p',
      );
    }

    if (hasAudio) {
      if (canCopyAudio) {
        args.push('-c:a', 'copy');
      } else {
        args.push('-af', 'aresample=async=1', '-c:a', 'aac', '-ac', '2', '-b:a', '192k');
      }
    }

    args.push('-movflags', '+faststart', outFile);

    const totalSec = probe.durationSec || 0;
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let lastErrLine = '';

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      const lines = text.split(/[\r\n]+/);
      for (const line of lines) {
        if (!line.trim()) continue;
        lastErrLine = line.trim();
        const m = line.match(/time=(\d{2}:\d{2}:\d{2}(?:\.\d+)?)/);
        if (m && totalSec > 0) {
          const t = parseClockToSec(m[1]);
          job.progress = Math.min(98, Math.max(2, Math.round((t / totalSec) * 100)));
        }
      }
    });

    child.on('close', (code) => {
      if (code === 0 && fs.existsSync(outFile)) {
        job.status = 'ready';
        job.progress = 100;
      } else {
        job.status = 'error';
        job.error = lastErrLine || `FFmpeg exited with code ${code}`;
        void fsp.rm(outFile, { force: true }).catch(() => {});
      }
    });

    res.json({ status: job.status, progress: job.progress });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to start remux.',
    });
  }
}

export async function handleServeRemuxMp4(req: Request, res: Response) {
  try {
    const id = String(req.params.id || '');
    const meta = getSession(id);
    if (!meta) {
      res.status(404).end();
      return;
    }
    const key = String(req.query.key || 'hevc_a0').replace(/[^a-z0-9_]/gi, '');
    const job = meta.remuxJobs[key];
    if (!job || job.status !== 'ready') {
      res.status(404).json({ error: 'Remuxed stream is not ready yet.' });
      return;
    }
    const st = await fsp.stat(job.outFile);
    const total = st.size;
    const range = req.headers.range;

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Cache-Control', 'no-store');

    if (range) {
      const match = range.match(/bytes=(\d+)-(\d*)/);
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
      if (start >= total || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(job.outFile, { start, end }).pipe(res);
    } else {
      res.status(200);
      res.setHeader('Content-Length', String(total));
      fs.createReadStream(job.outFile).pipe(res);
    }
  } catch {
    if (!res.headersSent) res.status(500).end();
  }
}

export async function handleServeSegment(req: Request, res: Response) {
  try {
    const id = String(req.params.id || '');
    const meta = getSession(id);
    if (!meta) {
      res.status(404).json({ error: 'Video session not found.' });
      return;
    }
    if (!meta.probe) {
      meta.probe = await probeMediaFile(inputFilePath(meta));
    }

    const start = Math.max(0, Number(req.query.start ?? 0) || 0);
    const duration = Math.min(20, Math.max(1, Number(req.query.duration ?? 8) || 8));
    const hevc = req.query.hevc === '1';
    const audioTrack = Math.max(0, Math.floor(Number(req.query.audioTrack ?? 0) || 0));

    const segKey = `${id}:${hevc ? 'hevc' : 'h264'}_a${audioTrack}_${start.toFixed(2)}_${duration.toFixed(2)}`;
    const segFile = path.join(sessionDir(id), `seg_${hevc ? 'hevc' : 'h264'}_a${audioTrack}_${start.toFixed(2)}_${duration.toFixed(2)}.mp4`);

    try {
      const buf = await fsp.readFile(segFile);
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Cache-Control', 'no-store');
      res.send(buf);
      return;
    } catch {
      // generate segment
    }

    let pending = inFlightSegments.get(segKey);
    if (!pending) {
      const probe = meta.probe;
      const canCopyVideo = hevc && ['h264', 'hevc'].includes(probe.videoCodec);
      const hasAudio = probe.audioStreams.length > 0;
      const audioInfo = probe.audioStreams[audioTrack] || probe.audioStreams[0];

      const args = [
        '-y',
        '-v',
        'error',
        '-threads',
        '0',
        '-ss',
        start.toFixed(3),
        '-i',
        inputFilePath(meta),
        '-t',
        duration.toFixed(3),
        '-map',
        '0:v:0',
      ];
      if (hasAudio) {
        args.push('-map', `0:a:${audioInfo ? audioInfo.audioIndex : 0}?`);
      } else {
        args.push('-an');
      }

      if (canCopyVideo) {
        args.push('-c:v', 'copy');
        if (probe.videoCodec === 'hevc') {
          args.push('-tag:v', 'hvc1');
        }
      } else {
        args.push(
          '-vf',
          'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-tune',
          'zerolatency',
          '-crf',
          '22',
          '-pix_fmt',
          'yuv420p',
        );
      }

      if (hasAudio) {
        args.push('-c:a', 'aac', '-ac', '2', '-b:a', '192k');
      }

      args.push(
        '-f',
        'mp4',
        '-movflags',
        'frag_keyframe+empty_moov+default_base_moof',
        segFile,
      );

      pending = (async () => {
        await runExecFile('ffmpeg', args);
        return await fsp.readFile(segFile);
      })().finally(() => {
        inFlightSegments.delete(segKey);
      });
      inFlightSegments.set(segKey, pending);
    }

    const buf = await pending;
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buf);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Segment generation failed.',
    });
  }
}

export async function handleServeAudioSegment(req: Request, res: Response) {
  try {
    const id = String(req.params.id || '');
    const meta = getSession(id);
    if (!meta) {
      res.status(404).end();
      return;
    }
    if (!meta.probe) {
      meta.probe = await probeMediaFile(inputFilePath(meta));
    }
    if (!meta.probe.audioStreams || meta.probe.audioStreams.length === 0) {
      res.status(404).json({ error: 'No audio track in this file.' });
      return;
    }
    const start = Math.max(0, Number(req.query.start ?? 0) || 0);
    const duration = Math.min(25, Math.max(1, Number(req.query.duration ?? 8) || 8));
    const audioTrack = Math.max(0, Math.floor(Number(req.query.audioTrack ?? 0) || 0));
    const audioInfo = meta.probe.audioStreams[audioTrack] || meta.probe.audioStreams[0];
    const sampleRate = 48000;

    const child = spawn(
      'ffmpeg',
      [
        '-v',
        'error',
        '-err_detect',
        'ignore_err',
        '-ss',
        start.toFixed(6),
        '-i',
        inputFilePath(meta),
        '-t',
        duration.toFixed(6),
        '-map',
        `0:a:${audioInfo ? audioInfo.audioIndex : 0}?`,
        '-vn',
        '-sn',
        '-dn',
        '-af',
        'aresample=async=1',
        '-ac',
        '2',
        '-ar',
        String(sampleRate),
        '-f',
        'f32le',
        'pipe:1',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );

    const chunks: Buffer[] = [];
    let errText = '';
    child.stdout.on('data', (c: Buffer) => chunks.push(c));
    child.stderr.on('data', (c: Buffer) => {
      errText += c.toString('utf8');
    });
    child.on('close', (code) => {
      if (code !== 0 || chunks.length === 0) {
        if (!res.headersSent) {
          res.status(500).json({ error: errText.trim() || 'Audio segment decode failed.' });
        }
        return;
      }
      res.setHeader('Content-Type', 'application/octet-stream');
      res.send(Buffer.concat(chunks));
    });
  } catch {
    if (!res.headersSent) res.status(500).end();
  }
}

const ALLOWED_MP3_BITRATES = new Set(['128k', '192k', '256k', '320k']);

function sanitizeMp3Title(raw: string, fallbackFileName: string): string {
  const base = (raw || path.basename(fallbackFileName, path.extname(fallbackFileName)) || 'audio')
    .replace(/[\r\n\t\0/\\:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  return base || 'converted-audio';
}

export async function handlePrepareMp3(req: Request, res: Response) {
  try {
    const id = String(req.params.id || '');
    const meta = getSession(id);
    if (!meta) {
      res.status(404).json({ error: 'Video session not found.' });
      return;
    }
    if (!meta.probe) {
      meta.probe = await probeMediaFile(inputFilePath(meta));
    }

    const probe = meta.probe;
    if (!probe.audioStreams || probe.audioStreams.length === 0) {
      res.status(422).json({ error: 'This video file has no audio track to convert.' });
      return;
    }

    const rawBitrate = String(req.query.bitrate || req.body?.bitrate || '192k').toLowerCase();
    const bitrate = ALLOWED_MP3_BITRATES.has(rawBitrate) ? rawBitrate : '192k';

    const requestedTrack = Math.floor(
      Number(req.query.audioTrack ?? req.body?.audioTrack ?? 0) || 0,
    );
    const audioTrack = Math.min(
      Math.max(0, requestedTrack),
      probe.audioStreams.length - 1,
    );
    const audioInfo = probe.audioStreams[audioTrack] || probe.audioStreams[0];

    const title = sanitizeMp3Title(
      String(req.query.title || req.body?.title || ''),
      meta.fileName,
    );
    const downloadName = `${title}.mp3`;
    const jobKey = `mp3_a${audioTrack}_b${bitrate}`;

    const existing = meta.mp3Jobs[jobKey];
    if (existing) {
      if (existing.status === 'ready' && fs.existsSync(existing.outFile)) {
        res.json({
          status: existing.status,
          progress: existing.progress,
          downloadName,
          sizeBytes: existing.sizeBytes,
          jobKey,
          url: `/api/video/session/${encodeURIComponent(id)}/output.mp3?key=${encodeURIComponent(jobKey)}&name=${encodeURIComponent(downloadName)}`,
        });
        return;
      }
      if (existing.status === 'running') {
        res.json({
          status: existing.status,
          progress: existing.progress,
          downloadName,
          jobKey,
        });
        return;
      }
    }

    const outFile = path.join(sessionDir(id), `${jobKey}.mp3`);
    const job = {
      status: 'running' as 'running' | 'ready' | 'error',
      progress: 2,
      outFile,
      downloadName,
      sizeBytes: undefined as number | undefined,
      error: undefined as string | undefined,
    };
    meta.mp3Jobs[jobKey] = job;

    const args = [
      '-y',
      '-v',
      'info',
      '-threads',
      '0',
      '-err_detect',
      'ignore_err',
      '-i',
      inputFilePath(meta),
      '-map',
      `0:a:${audioInfo ? audioInfo.audioIndex : 0}?`,
      '-vn',
      '-sn',
      '-dn',
      '-af',
      'aresample=async=1',
      '-ac',
      '2',
      '-ar',
      '44100',
      '-c:a',
      'libmp3lame',
      '-b:a',
      bitrate,
      '-id3v2_version',
      '3',
      '-metadata',
      `title=${title}`,
      outFile,
    ];

    const totalSec = probe.durationSec || 0;
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let lastErrLine = '';

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      const lines = text.split(/[\r\n]+/);
      for (const line of lines) {
        if (!line.trim()) continue;
        lastErrLine = line.trim();
        const m = line.match(/time=(\d{2}:\d{2}:\d{2}(?:\.\d+)?)/);
        if (m && totalSec > 0) {
          const t = parseClockToSec(m[1]);
          job.progress = Math.min(98, Math.max(3, Math.round((t / totalSec) * 100)));
        }
      }
    });

    child.on('close', (code) => {
      if (code === 0 && fs.existsSync(outFile)) {
        try {
          const st = fs.statSync(outFile);
          if (st.size > 0) {
            job.sizeBytes = st.size;
            job.status = 'ready';
            job.progress = 100;
            return;
          }
        } catch {
          // fall through to error
        }
      }
      job.status = 'error';
      job.error = lastErrLine || `FFmpeg exited with code ${code}`;
      void fsp.rm(outFile, { force: true }).catch(() => {});
    });

    res.json({
      status: job.status,
      progress: job.progress,
      downloadName,
      jobKey,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to convert video to MP3.',
    });
  }
}

export async function handleServeMp3(req: Request, res: Response) {
  try {
    const id = String(req.params.id || '');
    const meta = getSession(id);
    if (!meta) {
      res.status(404).end();
      return;
    }
    const key = String(req.query.key || 'mp3_a0_b192k').replace(/[^a-z0-9_]/gi, '');
    const job = meta.mp3Jobs[key];
    if (!job || job.status !== 'ready' || !fs.existsSync(job.outFile)) {
      res.status(404).json({ error: 'MP3 file is not ready yet.' });
      return;
    }

    const st = await fsp.stat(job.outFile);
    const total = st.size;
    const range = req.headers.range;
    const requestedName = String(req.query.name || job.downloadName || 'audio.mp3')
      .replace(/[\r\n\0/\\"]+/g, ' ')
      .trim();
    const safeName = requestedName.toLowerCase().endsWith('.mp3')
      ? requestedName
      : `${requestedName || 'audio'}.mp3`;
    const asciiFallback = safeName.replace(/[^\x20-\x7e]/g, '_') || 'audio.mp3';

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
    );

    if (range) {
      const match = range.match(/bytes=(\d+)-(\d*)/);
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
      if (start >= total || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(job.outFile, { start, end }).pipe(res);
    } else {
      res.status(200);
      res.setHeader('Content-Length', String(total));
      fs.createReadStream(job.outFile).pipe(res);
    }
  } catch {
    if (!res.headersSent) res.status(500).end();
  }
}
