import { execFile, spawn } from 'child_process';
import crypto from 'crypto';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import {
  assertSafePublicUrl,
  extractMediaFromPageWithPlaywright,
  getSessionRequestHeaders,
  parseProfileId,
  type BrowserProfileId,
} from './browserEngine.ts';

const execFileAsync = promisify(execFile);

const DOWNLOAD_ROOT = path.resolve('/tmp/nexus-url-downloads');
const MAX_DOWNLOAD_BYTES = 1500 * 1024 * 1024; // 1.5 GB cap
const JOB_TTL_MS = 25 * 60 * 1000;

export type QualityTier = '4K' | '1080p' | '720p' | '480p' | 'HD' | 'Original';

export interface VideoFormatOption {
  id: string;
  label: string;
  qualityTag: QualityTier;
  width: number;
  height: number;
  bandwidth: number;
  kind: 'mp4' | 'hls' | 'video';
  streamUrl: string;
  audioStreamUrl?: string;
  ext: string;
  estimatedSizeBytes?: number;
  durationSec?: number;
}

interface DownloadJob {
  id: string;
  dirPath: string;
  filePath: string;
  fileName: string;
  mimeType: string;
  status: 'starting' | 'downloading' | 'remuxing' | 'ready' | 'error';
  pct: number;
  downloadedBytes: number;
  totalBytes: number;
  durationSec: number;
  width: number;
  height: number;
  qualityLabel: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
  abortCtrl?: AbortController;
  ffmpegPid?: number;
}

const jobs = new Map<string, DownloadJob>();

function ensureDownloadRoot(): void {
  fs.mkdirSync(DOWNLOAD_ROOT, { recursive: true });
}

function cleanupOldJobs(): void {
  const now = Date.now();
  for (const [id, job] of jobs.entries()) {
    if (now - job.updatedAt > JOB_TTL_MS && job.status !== 'downloading' && job.status !== 'remuxing') {
      try {
        fs.rmSync(job.dirPath, { recursive: true, force: true });
      } catch {
        // ignore
      }
      jobs.delete(id);
    }
  }
}

setInterval(cleanupOldJobs, 5 * 60 * 1000).unref();

function resolveJobDir(jobId: string): string {
  if (!/^[a-f0-9-]{8,64}$/i.test(jobId)) {
    throw new Error('Invalid job identifier.');
  }
  ensureDownloadRoot();
  const dir = path.resolve(DOWNLOAD_ROOT, jobId);
  if (!dir.startsWith(DOWNLOAD_ROOT + path.sep)) {
    throw new Error('Invalid job directory.');
  }
  return dir;
}

function safeFileBase(raw: string, fallback = 'nexus-hd-video'): string {
  const cleaned = String(raw || '')
    .replace(/\.[^.]{2,5}$/, '')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 96);
  return cleaned || fallback;
}

function qualityTagFromHeight(h: number): QualityTier {
  if (h >= 2160) return '4K';
  if (h >= 1080) return '1080p';
  if (h >= 720) return '720p';
  if (h >= 480) return '480p';
  if (h > 0) return 'HD';
  return 'Original';
}

function formatQualityLabel(w: number, h: number, ext: string, bandwidth = 0): string {
  const parts: string[] = [];
  if (h >= 2160) parts.push(`4K Ultra HD (${h}p)`);
  else if (h >= 1440) parts.push(`2K QHD (${h}p)`);
  else if (h >= 1080) parts.push(`1080p Full HD`);
  else if (h >= 720) parts.push(`720p HD`);
  else if (h > 0) parts.push(`${h}p`);
  else parts.push('Best Original Quality');

  if (w > 0 && h > 0) {
    parts.push(`${w}x${h}`);
  }
  if (bandwidth > 0) {
    parts.push(`${(bandwidth / 1_000_000).toFixed(1)} Mbps`);
  }
  parts.push(ext.toUpperCase());
  return parts.join(' · ');
}

function parseAttributes(line: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /([A-Z0-9-]+)=("([^"]*)"|([^,]*))/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(line)) !== null) {
    attrs[m[1]] = (m[3] ?? m[4] ?? '').trim();
  }
  return attrs;
}

async function probeMediaUrl(
  urlStr: string,
  headers: Record<string, string>,
): Promise<{ width: number; height: number; durationSec: number; ext: string }> {
  const hdrLines = Object.entries(headers)
    .map(([k, v]) => `${k}: ${v.replace(/[\r\n]+/g, ' ')}`)
    .join('\r\n');
  try {
    const args = [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      ...(hdrLines ? ['-headers', hdrLines + '\r\n'] : []),
      urlStr,
    ];
    const { stdout } = await execFileAsync('/usr/bin/ffprobe', args, { timeout: 6500 });
    const info = JSON.parse(stdout) as {
      format?: { duration?: string; format_name?: string };
      streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
    };
    const v = info.streams?.find((s) => s.codec_type === 'video');
    const dur = Number(info.format?.duration || 0);
    const fmtName = String(info.format?.format_name || '').toLowerCase();
    const ext = fmtName.includes('matroska') ? 'mkv' : fmtName.includes('webm') ? 'webm' : 'mp4';
    return {
      width: Number(v?.width || 0),
      height: Number(v?.height || 0),
      durationSec: Number.isFinite(dur) ? dur : 0,
      ext,
    };
  } catch {
    return { width: 0, height: 0, durationSec: 0, ext: 'mp4' };
  }
}

async function probeLocalFile(filePath: string): Promise<{ width: number; height: number; durationSec: number }> {
  try {
    const { stdout } = await execFileAsync(
      '/usr/bin/ffprobe',
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { timeout: 6000 },
    );
    const info = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
    };
    const v = info.streams?.find((s) => s.codec_type === 'video');
    const dur = Number(info.format?.duration || 0);
    return {
      width: Number(v?.width || 0),
      height: Number(v?.height || 0),
      durationSec: Number.isFinite(dur) ? dur : 0,
    };
  } catch {
    return { width: 0, height: 0, durationSec: 0 };
  }
}

async function expandHlsMasterVariants(
  manifestUrl: URL,
  headers: Record<string, string>,
): Promise<VideoFormatOption[]> {
  try {
    const res = await fetch(manifestUrl.toString(), {
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const finalUrl = res.url ? await assertSafePublicUrl(res.url, false) : manifestUrl;
    const text = await res.text();
    if (!text.includes('#EXTM3U')) return [];

    const lines = text.split(/\r?\n/).map((l) => l.trim());
    const audioGroups = new Map<string, string>();

    for (const line of lines) {
      if (line.startsWith('#EXT-X-MEDIA:')) {
        const attrs = parseAttributes(line.slice('#EXT-X-MEDIA:'.length));
        if (attrs.TYPE === 'AUDIO' && attrs['GROUP-ID'] && attrs.URI) {
          try {
            const audioAbs = new URL(attrs.URI, finalUrl).toString();
            await assertSafePublicUrl(audioAbs, false);
            if (!audioGroups.has(attrs['GROUP-ID']) || attrs.DEFAULT === 'YES') {
              audioGroups.set(attrs['GROUP-ID'], audioAbs);
            }
          } catch {
            // ignore invalid URI
          }
        }
      }
    }

    const variants: VideoFormatOption[] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
      const attrs = parseAttributes(line.slice('#EXT-X-STREAM-INF:'.length));
      let uriLine = '';
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j] && !lines[j].startsWith('#')) {
          uriLine = lines[j];
          break;
        }
      }
      if (!uriLine) continue;
      try {
        const varAbs = new URL(uriLine, finalUrl).toString();
        await assertSafePublicUrl(varAbs, false);
        const [wStr, hStr] = String(attrs.RESOLUTION || '').split('x');
        const width = Number(wStr) || 0;
        const height = Number(hStr) || 0;
        const bandwidth = Number(attrs.BANDWIDTH || attrs['AVERAGE-BANDWIDTH'] || 0) || 0;
        const audioGroupId = attrs.AUDIO || '';
        const audioStreamUrl = audioGroupId ? audioGroups.get(audioGroupId) : undefined;
        variants.push({
          id: `hls-${variants.length}-${height || bandwidth}`,
          label: formatQualityLabel(width, height, 'mp4', bandwidth),
          qualityTag: qualityTagFromHeight(height),
          width,
          height,
          bandwidth,
          kind: 'hls',
          streamUrl: varAbs,
          audioStreamUrl,
          ext: 'mp4',
        });
      } catch {
        // skip blocked or malformed variant
      }
    }

    if (variants.length > 0) {
      variants.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));
      return variants;
    }

    // Single media playlist (not master)
    return [
      {
        id: 'hls-single',
        label: 'Best Available Quality · MP4',
        qualityTag: 'HD',
        width: 0,
        height: 0,
        bandwidth: 0,
        kind: 'hls',
        streamUrl: finalUrl.toString(),
        ext: 'mp4',
      },
    ];
  } catch {
    return [];
  }
}

async function tryFastSiteExtractors(
  targetUrl: URL,
  headers: Record<string, string>,
): Promise<{
  title: string;
  thumbnail?: string;
  formats: VideoFormatOption[];
} | null> {
  const host = targetUrl.hostname.toLowerCase();

  // 1. Vimeo public player config
  if (host === 'vimeo.com' || host.endsWith('.vimeo.com')) {
    const m = targetUrl.pathname.match(/\/(?:video\/)?(\d+)/);
    if (m) {
      try {
        const cfgRes = await fetch(`https://player.vimeo.com/video/${m[1]}/config`, {
          headers: { ...headers, Referer: targetUrl.toString() },
          signal: AbortSignal.timeout(6500),
        });
        if (cfgRes.ok) {
          const cfg = (await cfgRes.json()) as {
            video?: { title?: string; duration?: number; thumbs?: Record<string, string> };
            request?: { files?: { progressive?: Array<{ url: string; width?: number; height?: number; quality?: string }>; hls?: { cdns?: Record<string, { url?: string }>; default_cdn?: string } } };
          };
          const formats: VideoFormatOption[] = [];
          const prog = cfg.request?.files?.progressive || [];
          for (const p of prog) {
            if (!p.url) continue;
            const w = Number(p.width || 0);
            const h = Number(p.height || 0);
            formats.push({
              id: `vimeo-mp4-${h || formats.length}`,
              label: formatQualityLabel(w, h, 'mp4'),
              qualityTag: qualityTagFromHeight(h),
              width: w,
              height: h,
              bandwidth: 0,
              kind: 'mp4',
              streamUrl: p.url,
              ext: 'mp4',
              durationSec: cfg.video?.duration,
            });
          }
          const defCdn = cfg.request?.files?.hls?.default_cdn;
          const hlsUrl = (defCdn && cfg.request?.files?.hls?.cdns?.[defCdn]?.url) || '';
          if (hlsUrl && formats.length === 0) {
            const u = await assertSafePublicUrl(hlsUrl, true);
            const hlsVars = await expandHlsMasterVariants(u, headers);
            formats.push(...hlsVars);
          }
          if (formats.length > 0) {
            formats.sort((a, b) => b.height - a.height);
            return {
              title: cfg.video?.title || `Vimeo ${m[1]}`,
              thumbnail: cfg.video?.thumbs?.['1280'] || cfg.video?.thumbs?.base,
              formats,
            };
          }
        }
      } catch {
        // fall through
      }
    }
  }

  // 2. Dailymotion metadata API
  if (host.includes('dailymotion.com') || host === 'dai.ly') {
    const dmMatch = targetUrl.pathname.match(/(?:\/video\/|^\/)([a-zA-Z0-9]+)/);
    if (dmMatch) {
      try {
        const metaRes = await fetch(
          `https://www.dailymotion.com/player/metadata/video/${encodeURIComponent(dmMatch[1])}`,
          { headers, signal: AbortSignal.timeout(6500) },
        );
        if (metaRes.ok) {
          const meta = (await metaRes.json()) as {
            title?: string;
            duration?: number;
            posters?: Record<string, string>;
            qualities?: Record<string, Array<{ type?: string; url?: string }>>;
          };
          const formats: VideoFormatOption[] = [];
          const qObj = meta.qualities || {};
          for (const [qKey, list] of Object.entries(qObj)) {
            const first = Array.isArray(list) ? list[0] : null;
            if (!first?.url) continue;
            if (qKey === 'auto' || first.type?.includes('mpegURL')) {
              try {
                const u = await assertSafePublicUrl(first.url, true);
                const hlsVars = await expandHlsMasterVariants(u, headers);
                formats.push(...hlsVars);
              } catch {
                // ignore
              }
            } else {
              const h = Number.parseInt(qKey, 10) || 0;
              formats.push({
                id: `dm-${qKey}`,
                label: formatQualityLabel(0, h, 'mp4'),
                qualityTag: qualityTagFromHeight(h),
                width: 0,
                height: h,
                bandwidth: 0,
                kind: 'mp4',
                streamUrl: first.url,
                ext: 'mp4',
                durationSec: meta.duration,
              });
            }
          }
          if (formats.length > 0) {
            formats.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));
            return {
              title: meta.title || `Dailymotion ${dmMatch[1]}`,
              thumbnail: meta.posters?.['1080'] || meta.posters?.['720'],
              formats,
            };
          }
        }
      } catch {
        // fall through
      }
    }
  }

  // 3. Reddit video JSON
  if (host === 'reddit.com' || host.endsWith('.reddit.com')) {
    try {
      const jsonUrl = targetUrl.toString().replace(/\/?(\?.*)?$/, '.json$1');
      const rRes = await fetch(jsonUrl, {
        headers: { ...headers, Accept: 'application/json' },
        signal: AbortSignal.timeout(6500),
      });
      if (rRes.ok) {
        const json = (await rRes.json()) as Array<{
          data?: { children?: Array<{ data?: Record<string, unknown> }> };
        }>;
        const post = json?.[0]?.data?.children?.[0]?.data as Record<string, unknown> | undefined;
        const media = (post?.secure_media || post?.media) as
          | { reddit_video?: { fallback_url?: string; hls_url?: string; width?: number; height?: number; duration?: number } }
          | undefined;
        const rv = media?.reddit_video;
        if (rv?.hls_url || rv?.fallback_url) {
          const formats: VideoFormatOption[] = [];
          if (rv.hls_url) {
            const hlsVars = await expandHlsMasterVariants(await assertSafePublicUrl(rv.hls_url, true), headers);
            formats.push(...hlsVars);
          }
          if (rv.fallback_url) {
            const fallbackUrl = new URL(rv.fallback_url);
            const audioCandidate = `${fallbackUrl.origin}${fallbackUrl.pathname.replace(/DASH_[^/]+$/, 'DASH_AUDIO_128.mp4')}`;
            const w = Number(rv.width || 0);
            const h = Number(rv.height || 0);
            formats.push({
              id: `reddit-${h || 'hd'}`,
              label: formatQualityLabel(w, h, 'mp4'),
              qualityTag: qualityTagFromHeight(h),
              width: w,
              height: h,
              bandwidth: 0,
              kind: 'mp4',
              streamUrl: rv.fallback_url,
              audioStreamUrl: audioCandidate,
              ext: 'mp4',
              durationSec: rv.duration,
            });
          }
          if (formats.length > 0) {
            formats.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));
            return {
              title: String(post?.title || 'Reddit Video'),
              thumbnail: typeof post?.thumbnail === 'string' && post.thumbnail.startsWith('http') ? post.thumbnail : undefined,
              formats,
            };
          }
        }
      }
    } catch {
      // fall through
    }
  }

  return null;
}

function extractUrlsFromHtmlText(html: string, baseUrl: URL): {
  title: string;
  thumbnail?: string;
  mediaUrls: Array<{ url: string; kind: 'hls' | 'mp4' | 'video' }>;
} {
  const titleMatch =
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const thumbMatch = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
  const found: Array<{ url: string; kind: 'hls' | 'mp4' | 'video' }> = [];
  const seen = new Set<string>();

  const pushCandidate = (raw: string) => {
    const clean = raw
      .replace(/\\u002F/gi, '/')
      .replace(/\\\//g, '/')
      .replace(/&amp;/g, '&')
      .trim();
    if (!clean) return;
    try {
      const abs = new URL(clean, baseUrl).toString();
      if (!/^https?:\/\//i.test(abs)) return;
      if (seen.has(abs)) return;
      seen.add(abs);
      const kind: 'hls' | 'mp4' | 'video' = /\.m3u8(\?|$)/i.test(abs)
        ? 'hls'
        : /\.mp4(\?|$)/i.test(abs)
        ? 'mp4'
        : 'video';
      found.push({ url: abs, kind });
    } catch {
      // ignore
    }
  };

  for (const re of [
    /<meta[^>]+(?:property|name)=["'](?:og:video:secure_url|og:video:url|og:video|twitter:player:stream)["'][^>]+content=["']([^"']+)["']/gi,
    /<(?:video|source)[^>]+src=["']([^"']+)["']/gi,
    /["']contentUrl["']\s*:\s*["']([^"']+)["']/gi,
    /(https?:\\?\/\\?\/[^"'\s<>\\]+\.(?:m3u8|mp4|webm|mov)(?:\?[^"'\s<>\\]*)?)/gi,
  ]) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) {
      if (m[1]) pushCandidate(m[1]);
    }
  }

  return {
    title: (titleMatch?.[1] || baseUrl.hostname).replace(/\s+/g, ' ').trim(),
    thumbnail: thumbMatch?.[1],
    mediaUrls: found,
  };
}

export async function handleInspectVideoUrl(req: Request, res: Response): Promise<void> {
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  const profile = parseProfileId(req.body?.profile);
  if (!rawUrl) {
    res.status(400).json({ error: 'Please paste a valid HTTP or HTTPS video URL.' });
    return;
  }

  let targetUrl: URL;
  try {
    const withScheme = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    targetUrl = await assertSafePublicUrl(withScheme, true);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid video URL.' });
    return;
  }

  try {
    const hdrs = await getSessionRequestHeaders(profile, targetUrl);

    // 1. Direct HLS manifest URL
    if (/\.m3u8(\?|$|#)/i.test(targetUrl.pathname + targetUrl.search)) {
      const variants = await expandHlsMasterVariants(targetUrl, hdrs);
      if (variants.length > 0) {
        res.json({
          ok: true,
          title: safeFileBase(path.basename(targetUrl.pathname) || targetUrl.hostname),
          pageUrl: targetUrl.toString(),
          formats: variants,
        });
        return;
      }
    }

    // 2. Direct video file URL check via HEAD
    const directExtMatch = targetUrl.pathname.match(/\.(mp4|m4v|mkv|webm|mov|avi|ts)$/i);
    if (directExtMatch) {
      const ext = directExtMatch[1].toLowerCase();
      const [headRes, probe] = await Promise.all([
        fetch(targetUrl.toString(), { method: 'HEAD', headers: hdrs, redirect: 'follow', signal: AbortSignal.timeout(5000) }).catch(() => null),
        probeMediaUrl(targetUrl.toString(), hdrs),
      ]);
      const sizeBytes = Number(headRes?.headers.get('content-length') || 0) || undefined;
      res.json({
        ok: true,
        title: safeFileBase(path.basename(targetUrl.pathname) || targetUrl.hostname),
        pageUrl: targetUrl.toString(),
        formats: [
          {
            id: 'direct-original',
            label: formatQualityLabel(probe.width, probe.height, ext),
            qualityTag: qualityTagFromHeight(probe.height),
            width: probe.width,
            height: probe.height,
            bandwidth: 0,
            kind: ext === 'mp4' || ext === 'm4v' ? 'mp4' : 'video',
            streamUrl: (headRes?.url && (await assertSafePublicUrl(headRes.url, false).then((u) => u.toString()).catch(() => ''))) || targetUrl.toString(),
            ext: probe.ext || ext,
            estimatedSizeBytes: sizeBytes,
            durationSec: probe.durationSec || undefined,
          },
        ],
      });
      return;
    }

    // 3. Dedicated fast extractors (Vimeo, Dailymotion, Reddit)
    const fastSite = await tryFastSiteExtractors(targetUrl, hdrs);
    if (fastSite && fastSite.formats.length > 0) {
      res.json({
        ok: true,
        title: fastSite.title,
        pageUrl: targetUrl.toString(),
        thumbnail: fastSite.thumbnail,
        formats: fastSite.formats,
      });
      return;
    }

    // 4. Probe response headers + lightweight HTML inspection
    const headOrGet = await fetch(targetUrl.toString(), {
      method: 'GET',
      headers: hdrs,
      redirect: 'follow',
      signal: AbortSignal.timeout(9000),
    }).catch(() => null);

    let htmlTitle = targetUrl.hostname;
    let htmlThumb: string | undefined;
    const formats: VideoFormatOption[] = [];
    const seenStreamUrls = new Set<string>();

    if (headOrGet && headOrGet.ok) {
      const finalUrl = headOrGet.url ? await assertSafePublicUrl(headOrGet.url, false) : targetUrl;
      const ct = (headOrGet.headers.get('content-type') || '').toLowerCase();

      if (ct.includes('mpegurl')) {
        await headOrGet.body?.cancel().catch(() => {});
        const variants = await expandHlsMasterVariants(finalUrl, hdrs);
        if (variants.length > 0) {
          res.json({
            ok: true,
            title: safeFileBase(path.basename(finalUrl.pathname) || finalUrl.hostname),
            pageUrl: finalUrl.toString(),
            formats: variants,
          });
          return;
        }
      }

      if (ct.startsWith('video/')) {
        await headOrGet.body?.cancel().catch(() => {});
        const probe = await probeMediaUrl(finalUrl.toString(), hdrs);
        const sizeBytes = Number(headOrGet.headers.get('content-length') || 0) || undefined;
        res.json({
          ok: true,
          title: safeFileBase(path.basename(finalUrl.pathname) || finalUrl.hostname),
          pageUrl: finalUrl.toString(),
          formats: [
            {
              id: 'direct-ct-video',
              label: formatQualityLabel(probe.width, probe.height, probe.ext || 'mp4'),
              qualityTag: qualityTagFromHeight(probe.height),
              width: probe.width,
              height: probe.height,
              bandwidth: 0,
              kind: 'mp4',
              streamUrl: finalUrl.toString(),
              ext: probe.ext || 'mp4',
              estimatedSizeBytes: sizeBytes,
              durationSec: probe.durationSec || undefined,
            },
          ],
        });
        return;
      }

      if (ct.includes('text/html')) {
        const bodyText = (await headOrGet.text()).slice(0, 1_500_000);
        const extracted = extractUrlsFromHtmlText(bodyText, finalUrl);
        htmlTitle = extracted.title;
        htmlThumb = extracted.thumbnail;
        for (const item of extracted.mediaUrls.slice(0, 8)) {
          try {
            const u = await assertSafePublicUrl(item.url, true);
            if (item.kind === 'hls') {
              const vars = await expandHlsMasterVariants(u, hdrs);
              for (const v of vars) {
                if (!seenStreamUrls.has(v.streamUrl)) {
                  seenStreamUrls.add(v.streamUrl);
                  formats.push(v);
                }
              }
            } else if (!seenStreamUrls.has(u.toString())) {
              seenStreamUrls.add(u.toString());
              formats.push({
                id: `html-${formats.length}`,
                label: 'Page Video Stream · MP4',
                qualityTag: 'HD',
                width: 0,
                height: 0,
                bandwidth: 0,
                kind: item.kind,
                streamUrl: u.toString(),
                ext: 'mp4',
              });
            }
          } catch {
            // skip invalid candidate
          }
        }
      }
    }

    // 5. Playwright Chromium dynamic media inspector if HTML didn't yield explicit HD streams yet
    if (formats.length === 0) {
      const pw = await extractMediaFromPageWithPlaywright(targetUrl, profile);
      if (pw.title) htmlTitle = pw.title;
      if (pw.thumbnail) htmlThumb = pw.thumbnail;
      for (const cand of pw.candidates.slice(0, 10)) {
        try {
          const u = await assertSafePublicUrl(cand.url, true);
          if (cand.kind === 'hls') {
            const vars = await expandHlsMasterVariants(u, hdrs);
            for (const v of vars) {
              if (!seenStreamUrls.has(v.streamUrl)) {
                seenStreamUrls.add(v.streamUrl);
                formats.push(v);
              }
            }
          } else if (!seenStreamUrls.has(u.toString())) {
            seenStreamUrls.add(u.toString());
            const w = cand.width || 0;
            const h = cand.height || 0;
            formats.push({
              id: `pw-${formats.length}`,
              label: formatQualityLabel(w, h, 'mp4'),
              qualityTag: qualityTagFromHeight(h),
              width: w,
              height: h,
              bandwidth: 0,
              kind: cand.kind,
              streamUrl: u.toString(),
              ext: 'mp4',
            });
          }
        } catch {
          // ignore
        }
      }
    }

    if (formats.length === 0) {
      res.status(404).json({
        error:
          'No downloadable video stream was found at this URL. If the site requires sign-in or interactive playback, open it in Web & Stream (Brave/Google Browser), start playing the video, and save it from the stream bar.',
      });
      return;
    }

    // Enrich top direct stream with ffprobe dimensions if height is still 0
    if (formats[0].height === 0 && formats[0].kind !== 'hls') {
      const probed = await probeMediaUrl(formats[0].streamUrl, hdrs);
      if (probed.height > 0) {
        formats[0].width = probed.width;
        formats[0].height = probed.height;
        formats[0].qualityTag = qualityTagFromHeight(probed.height);
        formats[0].label = formatQualityLabel(probed.width, probed.height, formats[0].ext);
        formats[0].durationSec = probed.durationSec || undefined;
      }
    }

    formats.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));

    res.json({
      ok: true,
      title: safeFileBase(htmlTitle),
      pageUrl: targetUrl.toString(),
      thumbnail: htmlThumb,
      formats,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to inspect video URL.',
    });
  }
}

async function runDirectHttpDownload(
  job: DownloadJob,
  streamUrl: URL,
  headers: Record<string, string>,
): Promise<void> {
  const abortCtrl = new AbortController();
  job.abortCtrl = abortCtrl;
  job.status = 'downloading';
  job.updatedAt = Date.now();

  const upstream = await fetch(streamUrl.toString(), {
    headers,
    redirect: 'follow',
    signal: abortCtrl.signal,
  });

  if (!upstream.ok || !upstream.body) {
    throw new Error(`Source server returned HTTP ${upstream.status}`);
  }
  if (upstream.url) {
    await assertSafePublicUrl(upstream.url, false);
  }

  const total = Number(upstream.headers.get('content-length') || 0);
  if (total > MAX_DOWNLOAD_BYTES) {
    await upstream.body.cancel().catch(() => {});
    throw new Error('Video exceeds the 1.5 GB maximum download limit.');
  }
  job.totalBytes = Number.isFinite(total) ? total : 0;

  const outStream = fs.createWriteStream(job.filePath);
  const reader = upstream.body.getReader();
  let received = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_DOWNLOAD_BYTES) {
        throw new Error('Video exceeded the 1.5 GB maximum download limit.');
      }
      if (!outStream.write(Buffer.from(value))) {
        await new Promise<void>((resolve) => outStream.once('drain', resolve));
      }
      job.downloadedBytes = received;
      if (job.totalBytes > 0) {
        job.pct = Math.min(97, Math.round((received / job.totalBytes) * 97));
      } else {
        job.pct = Math.min(90, Math.round(received / (512 * 1024)));
      }
      job.updatedAt = Date.now();
    }
    await new Promise<void>((resolve, reject) => {
      outStream.end(() => resolve());
      outStream.on('error', reject);
    });
  } catch (err) {
    outStream.destroy();
    throw err;
  }

  const meta = await probeLocalFile(job.filePath);
  job.width = meta.width || job.width;
  job.height = meta.height || job.height;
  job.durationSec = meta.durationSec || job.durationSec;
  job.totalBytes = fs.statSync(job.filePath).size;
  job.downloadedBytes = job.totalBytes;
  if (job.height > 0) {
    job.qualityLabel = formatQualityLabel(job.width, job.height, 'mp4');
  }
  job.pct = 100;
  job.status = 'ready';
  job.updatedAt = Date.now();
}

async function runFfmpegMuxDownload(
  job: DownloadJob,
  videoUrl: URL,
  audioUrl: URL | null,
  headers: Record<string, string>,
  estimatedDurSec: number,
  maxTargetHeight: number,
): Promise<void> {
  job.status = 'downloading';
  job.updatedAt = Date.now();
  const hdrLines = Object.entries(headers)
    .map(([k, v]) => `${k}: ${v.replace(/[\r\n]+/g, ' ')}`)
    .join('\r\n');

  const inputArgs: string[] = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    ...(hdrLines ? ['-headers', hdrLines + '\r\n'] : []),
    '-i',
    videoUrl.toString(),
  ];

  if (audioUrl) {
    inputArgs.push(
      ...(hdrLines ? ['-headers', hdrLines + '\r\n'] : []),
      '-i',
      audioUrl.toString(),
      '-map',
      '0:v:0',
      '-map',
      '1:a:0?',
    );
  }

  // Remux video untouched unless user explicitly requested downscaling to a lower HD cap
  const needsScale = maxTargetHeight > 0 && job.height > maxTargetHeight;
  const videoCodecArgs = needsScale
    ? ['-vf', `scale=-2:'min(${maxTargetHeight},ih)'`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20']
    : ['-c:v', 'copy'];

  const args = [
    ...inputArgs,
    ...videoCodecArgs,
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ac',
    '2',
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
    job.filePath,
  ];

  await new Promise<void>((resolve, reject) => {
    const proc = spawn('/usr/bin/ffmpeg', args, { shell: false });
    job.ffmpegPid = proc.pid;
    let stderrBuf = '';
    let progressBuf = '';

    proc.stdout.on('data', (chunk: Buffer) => {
      progressBuf += chunk.toString('utf8');
      const lines = progressBuf.split(/\r?\n/);
      progressBuf = lines.pop() || '';
      for (const l of lines) {
        const [k, v] = l.split('=');
        if (k === 'total_size' && v) {
          const b = Number(v);
          if (Number.isFinite(b) && b > 0) job.downloadedBytes = b;
        } else if (k === 'out_time_us' && v && estimatedDurSec > 0) {
          const sec = Number(v) / 1_000_000;
          if (Number.isFinite(sec)) {
            job.pct = Math.min(96, Math.max(5, Math.round((sec / estimatedDurSec) * 95)));
          }
        }
      }
      job.updatedAt = Date.now();
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
      if (stderrBuf.length > 2000) stderrBuf = stderrBuf.slice(-2000);
    });

    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      job.ffmpegPid = undefined;
      if (code === 0 && fs.existsSync(job.filePath)) {
        resolve();
      } else {
        reject(new Error(stderrBuf.trim() || `FFmpeg exited with status ${code}`));
      }
    });
  });

  const meta = await probeLocalFile(job.filePath);
  job.width = meta.width || job.width;
  job.height = meta.height || job.height;
  job.durationSec = meta.durationSec || job.durationSec;
  job.totalBytes = fs.statSync(job.filePath).size;
  job.downloadedBytes = job.totalBytes;
  if (job.height > 0) {
    job.qualityLabel = formatQualityLabel(job.width, job.height, 'mp4');
  }
  job.pct = 100;
  job.status = 'ready';
  job.updatedAt = Date.now();
}

export async function handleStartDownloadJob(req: Request, res: Response): Promise<void> {
  const rawStreamUrl = typeof req.body?.streamUrl === 'string' ? req.body.streamUrl.trim() : '';
  const rawAudioUrl = typeof req.body?.audioStreamUrl === 'string' ? req.body.audioStreamUrl.trim() : '';
  const rawReferer = typeof req.body?.refererUrl === 'string' ? req.body.refererUrl.trim() : '';
  const profile = parseProfileId(req.body?.profile);
  const kind = String(req.body?.kind || 'mp4');
  const title = safeFileBase(typeof req.body?.title === 'string' ? req.body.title : 'nexus-hd-video');
  const width = Number(req.body?.width || 0) || 0;
  const height = Number(req.body?.height || 0) || 0;
  const durationSec = Number(req.body?.durationSec || 0) || 0;
  const maxTargetHeight = Number(req.body?.maxTargetHeight || 0) || 0;

  if (!rawStreamUrl) {
    res.status(400).json({ error: 'Missing streamUrl.' });
    return;
  }

  let streamUrl: URL;
  let audioUrl: URL | null = null;
  try {
    streamUrl = await assertSafePublicUrl(rawStreamUrl, true);
    if (rawAudioUrl) {
      audioUrl = await assertSafePublicUrl(rawAudioUrl, true);
    }
    if (rawReferer) {
      await assertSafePublicUrl(rawReferer, false);
    }
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid stream URL.' });
    return;
  }

  const jobId = crypto.randomUUID();
  const dirPath = resolveJobDir(jobId);
  fs.mkdirSync(dirPath, { recursive: true });

  const qSuffix = height > 0 ? `_${height}p` : '_HD';
  const fileName = `${title}${qSuffix}.mp4`;
  const filePath = path.join(dirPath, 'video.mp4');

  const job: DownloadJob = {
    id: jobId,
    dirPath,
    filePath,
    fileName,
    mimeType: 'video/mp4',
    status: 'starting',
    pct: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    durationSec,
    width,
    height,
    qualityLabel: formatQualityLabel(width, height, 'mp4'),
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  jobs.set(jobId, job);

  const headers = await getSessionRequestHeaders(profile, streamUrl);
  if (rawReferer) headers.Referer = rawReferer;

  const isHls = kind === 'hls' || /\.m3u8(\?|$|#)/i.test(streamUrl.pathname + streamUrl.search);
  const needsFfmpeg = isHls || Boolean(audioUrl) || (maxTargetHeight > 0 && height > maxTargetHeight);

  void (async () => {
    try {
      if (needsFfmpeg) {
        await runFfmpegMuxDownload(job, streamUrl, audioUrl, headers, durationSec, maxTargetHeight);
      } else {
        await runDirectHttpDownload(job, streamUrl, headers);
      }
    } catch (err) {
      job.status = 'error';
      job.error = err instanceof Error ? err.message : 'Download failed.';
      job.updatedAt = Date.now();
    }
  })();

  res.json({
    ok: true,
    jobId: job.id,
    fileName: job.fileName,
    status: job.status,
  });
}

export function handleGetDownloadJob(req: Request, res: Response): void {
  const jobId = String(req.params.id || '');
  const job = jobs.get(jobId);
  if (!job) {
    res.status(404).json({ error: 'Download job not found or expired.' });
    return;
  }
  job.updatedAt = Date.now();
  res.json({
    ok: true,
    jobId: job.id,
    status: job.status,
    pct: job.pct,
    downloadedBytes: job.downloadedBytes,
    totalBytes: job.totalBytes,
    durationSec: job.durationSec,
    width: job.width,
    height: job.height,
    qualityLabel: job.qualityLabel,
    fileName: job.fileName,
    error: job.error,
  });
}

export function handleServeDownloadJobFile(req: Request, res: Response): void {
  const jobId = String(req.params.id || '');
  const job = jobs.get(jobId);
  if (!job || job.status !== 'ready' || !fs.existsSync(job.filePath)) {
    res.status(404).json({ error: 'Downloaded HD video is not ready.' });
    return;
  }
  job.updatedAt = Date.now();
  const stat = fs.statSync(job.filePath);
  const total = stat.size;
  const safeName = job.fileName.replace(/[^a-zA-Z0-9._ -]/g, '_');

  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'no-store');
  if (req.query.download === '1') {
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  }

  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const m = /^bytes=(\d+)-(\d*)$/.exec(String(rangeHeader));
    if (m) {
      const start = Number(m[1]);
      const end = m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
      if (start < total && end >= start) {
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(job.filePath, { start, end }).pipe(res);
        return;
      }
    }
  }

  res.setHeader('Content-Length', String(total));
  fs.createReadStream(job.filePath).pipe(res);
}

export function handleDeleteDownloadJob(req: Request, res: Response): void {
  const jobId = String(req.params.id || '');
  const job = jobs.get(jobId);
  if (job) {
    try {
      job.abortCtrl?.abort();
      if (job.ffmpegPid) {
        process.kill(job.ffmpegPid, 'SIGKILL');
      }
    } catch {
      // ignore
    }
    try {
      fs.rmSync(job.dirPath, { recursive: true, force: true });
    } catch {
      // ignore
    }
    jobs.delete(jobId);
  }
  res.json({ ok: true });
}
